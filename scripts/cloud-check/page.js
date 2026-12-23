// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// The trial's page (ADR-0028 #9): signs in to OneDrive or Dropbox with PKCE and a full-page redirect, as the
// app will, runs checks.js and shows its report to copy.
//
// The tokens stay in this page's memory: nothing stores them, and a reload forgets them. Only the state and
// the verifier of one sign-in wait in `sessionStorage` while the person is at the service, and the answer is
// taken out of the address before anything else runs.
import { checkDropbox, checkMicrosoft, Report } from './checks.js';
import { config } from './config.js';

const KEY = 'mainspring:cloud-check';
/** @typedef {'microsoft' | 'shared' | 'dropbox'} What `shared`: Microsoft, with the permission for shared files. */
/** @typedef {{ what: What, state: string, verifier: string, link: string }} Pending */

/** The page's own address, as both services have it registered. */
const redirect = new URL('./', location.href).href;
const MICROSOFT = 'https://login.microsoftonline.com/common/oauth2/v2.0';

/** @type {Record<What, { id: string, authorize: string, token: string, more: Record<string, string> }>} */
const SERVICES = {
	microsoft: {
		id: config.microsoft,
		authorize: `${MICROSOFT}/authorize`,
		token: `${MICROSOFT}/token`,
		more: {
			scope: 'Files.ReadWrite offline_access openid profile',
			response_mode: 'query',
			prompt: 'select_account',
		},
	},
	shared: {
		id: config.microsoft,
		authorize: `${MICROSOFT}/authorize`,
		token: `${MICROSOFT}/token`,
		more: {
			scope: 'Files.ReadWrite.All offline_access openid profile',
			response_mode: 'query',
			prompt: 'select_account',
		},
	},
	dropbox: {
		id: config.dropbox,
		authorize: 'https://www.dropbox.com/oauth2/authorize',
		token: 'https://api.dropboxapi.com/oauth2/token',
		more: { token_access_type: 'offline' },
	},
};

/** @template {HTMLElement} T @param {string} id @param {new () => T} type @returns {T} */
function el(id, type) {
	const e = document.getElementById(id);
	if (!(e instanceof type)) throw new Error(`cloud-check: no #${id}`);
	return e;
}
const out = el('report', HTMLElement);
const status = el('status', HTMLElement);
const link = el('link', HTMLInputElement);
const copy = el('copy', HTMLButtonElement);

/** @param {Uint8Array} b */
const base64url = (b) =>
	btoa(String.fromCharCode(...b))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** @param {What} what */
async function signIn(what) {
	const s = SERVICES[what];
	/** @type {Pending} */
	const p = { what, state: random(), verifier: random(), link: link.value.trim() };
	sessionStorage.setItem(KEY, JSON.stringify(p));
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.verifier));
	const q = new URLSearchParams({
		client_id: s.id,
		response_type: 'code',
		redirect_uri: redirect,
		state: p.state,
		code_challenge: base64url(new Uint8Array(hash)),
		code_challenge_method: 'S256',
		...s.more,
	});
	location.assign(`${s.authorize}?${q}`);
}

/** @param {What} what @param {Record<string, string>} fields */
async function token(what, fields) {
	const s = SERVICES[what];
	const res = await fetch(s.token, {
		method: 'POST',
		body: new URLSearchParams({ client_id: s.id, ...fields }),
	});
	const json = await res.json().catch(() => null);
	const error = String(json?.error_description ?? json?.error ?? '');
	// Microsoft's own number for what went wrong; the text around it can name the account.
	const code = /AADSTS\d+/.exec(error)?.[0] ?? String(json?.error ?? '').slice(0, 60);
	return { ok: res.ok, json, said: `${res.status} ${res.ok ? '' : code}`.trim() };
}

function browser() {
	const ua = navigator.userAgent;
	const find = (/** @type {RegExp} */ r) => r.exec(ua)?.[0] ?? '';
	const engine = /Firefox|FxiOS|Edg|CriOS|Chrome|Safari/;
	const system = /iPhone|iPad|Android|Windows|Mac OS X|Linux/;
	return `${find(engine) || 'browser'}, ${find(system) || 'system'}`;
}

/** What the service sent the person back with, if this is such a visit. */
async function finish() {
	const q = new URL(location.href).searchParams;
	const [code, state, error] = [q.get('code'), q.get('state'), q.get('error')];
	if (state === null || (code === null && error === null)) return;
	const text = sessionStorage.getItem(KEY);
	sessionStorage.removeItem(KEY);
	history.replaceState(null, '', redirect);
	/** @type {Pending | null} */
	const p = text === null ? null : JSON.parse(text);
	if (!p || p.state !== state) {
		status.textContent = 'This sign-in started in another tab. Please start again.';
		return;
	}
	link.value = p.link;
	const report = new Report((l) => {
		out.append(`${l.ok === null ? '-' : l.ok ? 'ok' : 'NO'} ${l.name}: ${l.got}\n`);
	});
	report.add(p.what === 'dropbox' ? 'Dropbox' : 'Microsoft', null, `${p.what}, ${browser()}`);
	status.textContent = 'Checking… This takes about half a minute.';
	if (code === null) {
		const why = /AADSTS\d+/.exec(q.get('error_description') ?? '')?.[0] ?? '';
		report.add('sign-in', false, `${error} ${why}`.trim());
	} else {
		const t = await token(p.what, {
			grant_type: 'authorization_code',
			code,
			code_verifier: p.verifier,
			redirect_uri: redirect,
		});
		const lasts = t.json?.expires_in ? `, for ${t.json.expires_in} s` : '';
		const again = t.json?.refresh_token ? ', can be renewed' : ', cannot be renewed';
		report.add('sign-in', t.ok, t.ok ? `${t.said}${lasts}${again}` : t.said);
		if (t.ok) {
			report.add('permissions', null, String(t.json.scope ?? 'not said'));
			const o = { fetch: fetch.bind(globalThis), token: String(t.json.access_token), report };
			if (p.what === 'dropbox') await checkDropbox(o);
			else await checkMicrosoft({ ...o, link: p.link });
			await report.check('renewing the sign-in', async () => {
				const r = await token(p.what, {
					grant_type: 'refresh_token',
					refresh_token: String(t.json.refresh_token ?? ''),
				});
				const end = r.json?.refresh_token_expires_in;
				return [r.ok, `${r.said}${end ? `, until ${end} s from now` : ''}`];
			});
		}
	}
	status.textContent = 'Done. Please copy the report and send it back.';
	copy.hidden = false;
	copy.onclick = async () => {
		await navigator.clipboard.writeText(report.text());
		copy.textContent = 'Copied';
	};
}

for (const what of /** @type {const} */ (['microsoft', 'shared', 'dropbox'])) {
	const b = el(what, HTMLButtonElement);
	b.disabled = !SERVICES[what].id;
	b.onclick = () => void signIn(what);
}
if (!config.microsoft && !config.dropbox) status.textContent = 'This site has no app ids yet.';
void finish();
