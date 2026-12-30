// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// What the trial asks OneDrive and Dropbox (ADR-0028 #9; phase-5.md "What T33 tries first"): each check is
// one line of the report, with what the documents say and what the service did. The page (page.js) signs in
// and shows it; the tests run the same checks against small fakes, one that behaves and one that does not.
//
// - It makes one folder, "Mainspring check", with a name of its own if there is one already, and writes
//   and deletes only files it made in it. It opens nothing else, except a folder whose link is pasted.
// - The report never has a token, an address, an id, a name or a mail address: only status codes, error
//   codes, and hosts whose first part is cut (`*.sharepoint.com`), as that can be a company's name.

/** @typedef {{ name: string, ok: boolean | null, got: string }} Line `ok`: null is a fact, not a check. */
/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} Fetch */

export const FOLDER = 'Mainspring check';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const DBX = 'https://api.dropboxapi.com/2';
const DBX_CONTENT = 'https://content.dropboxapi.com/2';
const A = 'task a "A" { duration 1d }\n';
const B = 'task a "B" { duration 2d }\n';
const C = 'task a "C, é" { duration 3d }\n';

/** A host without the part that can name a company or a person. @param {string} url */
export function hostOf(url) {
	const parts = new URL(url).hostname.split('.');
	return parts.length > 2 ? `*.${parts.slice(1).join('.')}` : parts.join('.');
}

/** The code of an answer's error, never its text. @param {any} json */
function codeOf(json) {
	const e = json?.error;
	const code = typeof e === 'string' ? e : (e?.code ?? json?.error_summary ?? '');
	return String(code)
		.replace(/[^A-Za-z0-9_./-].*$/s, '')
		.slice(0, 60);
}

/** Dropbox's fingerprint of a file of up to 4 MB: the SHA-256 of its SHA-256. @param {string} text */
export async function contentHash(text) {
	const block = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', block));
	return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What an upload that had to be refused left behind. @param {string | null} now @param {string} before @param {string} sent */
const left = (now, before, sent) =>
	`the text ${now === before ? 'kept' : now === sent ? 'REPLACED' : 'not readable'}`;

/**
 * Without its first file the trial has nothing to work on: every line after it would say no.
 * @param {Report} report @param {string} service @param {string} said
 */
const stop = (report, service, said) =>
	report.add(
		'the other checks',
		null,
		/insufficient_space|insufficientStorage|quotaLimitReached|^507/.test(said)
			? `not tried: this ${service} is full. Make some room in it, then start again`
			: 'not tried, as the first file could not be saved',
	);

/** Collects the lines; a check that throws is a line too, and the next one goes on. */
export class Report {
	/** @param {(l: Line) => void} [shown] */
	constructor(shown = () => {}) {
		/** @type {Line[]} */
		this.lines = [];
		this.shown = shown;
	}
	/** @param {string} name @param {boolean | null} ok @param {string} got */
	add(name, ok, got) {
		const line = { name, ok, got };
		this.lines.push(line);
		this.shown(line);
	}
	/** @param {string} name @param {() => Promise<[boolean | null, string]>} f */
	async check(name, f) {
		try {
			this.add(name, ...(await f()));
		} catch (e) {
			// A page is not told why a request failed: no network, no CORS or our own policy.
			this.add(name, false, `no answer (${e instanceof Error ? e.name : 'error'})`);
		}
	}
	text() {
		return this.lines
			.map((l) => `${l.ok === null ? '-' : l.ok ? 'ok' : 'NO'} ${l.name}: ${l.got}`)
			.join('\n');
	}
}

/**
 * One call: the status, the error's code and the JSON.
 * @param {Fetch} fetch @param {string} url @param {RequestInit} [init]
 */
async function call(fetch, url, init) {
	const res = await fetch(url, { cache: 'no-store', ...init });
	const text = await res.text();
	/** @type {any} */
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		// A file's text, or an empty answer.
	}
	const code = res.ok ? '' : codeOf(json);
	return { ok: res.ok, status: res.status, json, text, said: `${res.status} ${code}`.trim(), res };
}

/**
 * OneDrive. `link`: a sharing link of a folder, to see what the permission reaches; read only.
 * @param {{ fetch: Fetch, token: string, link?: string, report: Report }} o
 */
export async function checkMicrosoft({ fetch, token, link, report }) {
	/** @param {string} path @param {RequestInit & { headers?: Record<string, string> }} [init] */
	const graph = (path, init = {}) =>
		call(fetch, GRAPH + path, {
			...init,
			headers: { authorization: `Bearer ${token}`, ...init.headers },
		});
	const json = { 'content-type': 'application/json' };
	const bytes = { 'content-type': 'application/octet-stream' };

	const drive = await graph('/me/drive?$select=driveType');
	report.add('drive', drive.ok, drive.ok ? drive.json.driveType : drive.said);
	const made = await graph('/me/drive/root/children', {
		method: 'POST',
		headers: json,
		body: JSON.stringify({
			name: FOLDER,
			folder: {},
			'@microsoft.graph.conflictBehavior': 'rename',
		}),
	});
	report.add('make a folder', made.ok, made.said);
	if (!made.ok) return;
	const at = `/me/drive/items/${made.json.id}`;
	/** @param {string} name @param {string} text @param {Record<string, string>} [headers] */
	const put = (name, text, headers = {}, query = '') =>
		graph(`${at}:/${name}:/content${query}`, {
			method: 'PUT',
			headers: { ...bytes, ...headers },
			body: text,
		});
	const list = async () => {
		const r = await graph(`${at}/children?$top=200`);
		/** @type {Map<string, any>} */
		const files = new Map((r.json?.value ?? []).map((/** @type {any} */ f) => [f.name, f]));
		return { ...r, files };
	};
	/** What a file says now, by the address the listing gives. @param {string} name */
	const read = async (name) => {
		const url = (await list()).files.get(name)?.['@microsoft.graph.downloadUrl'];
		if (!url) return null;
		return (await call(fetch, url)).text;
	};

	const only = '?@microsoft.graph.conflictBehavior=fail';
	const first = await put('plan.tjp', A, {}, only);
	report.add('new file', first.status === 201, first.said);
	if (!first.ok) return stop(report, 'OneDrive', first.said);
	await report.check('new file over one that is there is refused', async () => {
		const r = await put('plan.tjp', B, {}, only);
		return [r.status === 409 && (await read('plan.tjp')) === A, r.said];
	});
	/** @type {string} */
	const old = first.json?.eTag ?? '';
	/** @type {string} */
	const oldC = first.json?.cTag ?? '';
	/** @type {string} */
	let tag = '';
	await report.check('simple upload with the right eTag', async () => {
		const r = await put('plan.tjp', B, { 'if-match': old });
		tag = r.json?.eTag ?? '';
		return [r.ok && tag !== old, r.said];
	});
	await report.check('simple upload with an old eTag is refused', async () => {
		const r = await put('plan.tjp', C, { 'if-match': old });
		const now = await read('plan.tjp');
		return [r.status === 412 && now === B, `${r.said}, ${left(now, B, C)}`];
	});
	await report.check('simple upload with an old cTag', async () => {
		const r = await put('ctag.tjp', A);
		const next = await put('ctag.tjp', B, { 'if-match': r.json?.cTag ?? oldC });
		const last = await put('ctag.tjp', C, { 'if-match': r.json?.cTag ?? oldC });
		return [null, `right ${next.said}, old ${last.said}`];
	});

	/** @param {string} name @param {string} etag */
	const session = (name, etag) =>
		graph(`${at}:/${name}:/createUploadSession`, {
			method: 'POST',
			headers: { ...json, ...(etag ? { 'if-match': etag } : {}) },
			body: JSON.stringify({
				item: { '@microsoft.graph.conflictBehavior': etag ? 'replace' : 'fail' },
			}),
		});
	/** @param {string} url @param {string} text */
	const send = (url, text) => {
		const body = new TextEncoder().encode(text);
		return call(fetch, url, {
			method: 'PUT',
			headers: { 'content-range': `bytes 0-${body.length - 1}/${body.length}` },
			body,
		});
	};
	await report.check('upload session with an old eTag is refused', async () => {
		const s = await session('plan.tjp', old);
		if (!s.ok) return [s.status === 412, `at its start: ${s.said}`];
		const r = await send(s.json.uploadUrl, C);
		return [!r.ok && (await read('plan.tjp')) === B, `at the upload: ${r.said}`];
	});
	await report.check('upload session, the file changed after its start', async () => {
		const now = (await list()).files.get('plan.tjp')?.eTag ?? tag;
		const s = await session('plan.tjp', now);
		if (!s.ok) return [false, `at its start: ${s.said}`];
		report.add('upload host', null, hostOf(s.json.uploadUrl));
		const other = await put('plan.tjp', A);
		const r = await send(s.json.uploadUrl, C);
		const text = await read('plan.tjp');
		return [other.ok && !r.ok && text === A, `${r.said}, ${left(text, A, C)}`];
	});

	await report.check('listing with versions and download addresses', async () => {
		const l = await list();
		const f = l.files.get('plan.tjp');
		const url = f?.['@microsoft.graph.downloadUrl'];
		if (url) report.add('download host', null, hostOf(url));
		return [!!f?.eTag && !!f?.cTag && !!url, `${l.said}, ${l.files.size} files`];
	});
	await report.check(
		'a listing for the check every 30 seconds, only the fields it needs',
		async () => {
			const r = await graph(`${at}/children?$select=id,name,eTag,cTag,size,file,folder&$top=200`);
			return [!!r.json?.value?.[0]?.eTag, r.said];
		},
	);
	await report.check('text comes back byte for byte', async () => {
		await put('bytes.tji', `\uFEFF${C}`.replaceAll('\n', '\r\n'));
		const url = (await list()).files.get('bytes.tji')?.['@microsoft.graph.downloadUrl'];
		const got = new Uint8Array(await (await fetch(url, { cache: 'no-store' })).arrayBuffer());
		const want = new TextEncoder().encode(`\uFEFF${C}`.replaceAll('\n', '\r\n'));
		return [
			got.length === want.length && got.every((b, i) => b === want[i]),
			`${got.length} bytes`,
		];
	});
	// Whether a save arrived whose answer was lost: the file's own history says it.
	await report.check('the history has the text a save replaced', async () => {
		await put('kept.tji', A);
		await put('kept.tji', B);
		await put('kept.tji', C);
		const id = (await list()).files.get('kept.tji')?.id;
		const r = await graph(`/me/drive/items/${id}/versions`);
		/** @type {any[]} */
		const all = r.json?.value ?? [];
		const size = new TextEncoder().encode(B).length;
		const was = all.slice(1).find((v) => v.size === size);
		const said = `3 saves, ${all.length} versions, sizes ${all.map((v) => v.size).join(' ')}`;
		const url = was?.['@microsoft.graph.downloadUrl'];
		if (url) {
			report.add('host of an old version', null, hostOf(url));
			const old = await call(fetch, url);
			return [old.text === B, `${said}, its address ${old.said}`];
		}
		if (!was) return [false, `${r.said}, ${said}`];
		const old = await graph(`/me/drive/items/${id}/versions/${was.id}/content`);
		return [old.text === B, `${said}, no address, its content ${old.said}`];
	});
	if (link) {
		await report.check('a shared folder with this permission', async () => {
			const id = `u!${btoa(link).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`;
			const r = await graph(`/shares/${id}/driveItem?$select=id,folder,parentReference`);
			if (!r.ok) return [false, r.said];
			const { id: item, parentReference: p } = r.json;
			const l = await graph(
				`/drives/${p?.driveId}/items/${item}/children?$select=name,eTag&$top=5`,
			);
			return [l.ok, `the link ${r.said}, its files ${l.said}`];
		});
	}
}

/**
 * Dropbox.
 * @param {{ fetch: Fetch, token: string, report: Report }} o
 */
export async function checkDropbox({ fetch, token, report }) {
	const auth = { authorization: `Bearer ${token}` };
	/** @param {string} route @param {unknown} arg @param {Record<string, string>} [headers] */
	const api = (route, arg, headers = {}) =>
		call(fetch, `${DBX}/${route}`, {
			method: 'POST',
			headers: { ...auth, 'content-type': 'application/json', ...headers },
			body: JSON.stringify(arg),
		});
	/** @param {unknown} arg A header holds ASCII only. */
	const inHeader = (arg) =>
		JSON.stringify(arg).replace(
			/[\u007f-\uffff]/g,
			(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
		);
	/** @param {string} route @param {unknown} arg @param {string | Uint8Array<ArrayBuffer>} [body] */
	const content = (route, arg, body) =>
		call(fetch, `${DBX_CONTENT}/${route}`, {
			method: 'POST',
			headers: {
				...auth,
				'dropbox-api-arg': inHeader(arg),
				...(body === undefined ? {} : { 'content-type': 'application/octet-stream' }),
			},
			...(body === undefined ? {} : { body }),
		});

	const made = await api('files/create_folder_v2', { path: `/${FOLDER}`, autorename: true });
	report.add('make a folder', made.ok, made.said);
	if (!made.ok) return;
	/** @type {string} */
	const at = made.json.metadata.id;
	/** @param {string} name @param {string} text @param {unknown} mode */
	const put = (name, text, mode) =>
		content(
			'files/upload',
			{ path: `${at}/${name}`, mode, autorename: false, strict_conflict: true, mute: true },
			new TextEncoder().encode(text),
		);
	/** @param {string} rev */
	const update = (rev) => ({ '.tag': 'update', update: rev });
	/** @param {string} name */
	const read = async (name) => (await content('files/download', { path: `${at}/${name}` })).text;

	const first = await put('plan.tjp', A, 'add');
	report.add('new file, the token as a header', first.ok, first.said);
	if (!first.ok) return stop(report, 'Dropbox', first.said);
	/** @type {string} */
	const old = first.json?.rev ?? '';
	await report.check('download, the token as a header', async () => {
		const r = await content('files/download', { path: `${at}/plan.tjp` });
		const result = r.res.headers.get('dropbox-api-result') !== null;
		return [r.text === A, `${r.said}, its version ${result ? 'readable' : 'NOT readable'}`];
	});
	await report.check('new file over one that is there is refused', async () => {
		const r = await put('plan.tjp', B, 'add');
		return [r.status === 409 && (await read('plan.tjp')) === A, r.said];
	});
	/** @type {string} */
	let cursor = '';
	await report.check('listing with versions', async () => {
		const r = await api('files/list_folder', { path: at, recursive: true });
		cursor = r.json?.cursor ?? '';
		const f = r.json?.entries?.find((/** @type {any} */ e) => e.name === 'plan.tjp');
		return [f?.rev === old && cursor !== '', r.said];
	});
	await report.check('upload with the right version', async () => {
		const r = await put('plan.tjp', B, update(old));
		return [r.ok && r.json?.rev !== old, r.said];
	});
	await report.check('upload with an old version is refused', async () => {
		const r = await put('plan.tjp', C, update(old));
		const now = await read('plan.tjp');
		return [r.status === 409 && now === B, `${r.said}, ${left(now, B, C)}`];
	});
	await report.check('the cursor shows the change', async () => {
		const r = await api('files/list_folder/continue', { cursor });
		return [r.json?.entries?.length === 1, `${r.said}, ${r.json?.entries?.length ?? 0} changes`];
	});
	// Whether a save arrived whose answer was lost: the file's own history says it, by a fingerprint.
	await report.check('the history has the text a save replaced', async () => {
		const up = await put('kept.tji', A, 'add');
		const next = await put('kept.tji', B, update(up.json?.rev ?? ''));
		await put('kept.tji', C, update(next.json?.rev ?? ''));
		const r = await api('files/list_revisions', {
			path: `${at}/kept.tji`,
			mode: 'path',
			limit: 100,
		});
		/** @type {any[]} */
		const all = r.json?.entries ?? [];
		const want = await contentHash(B);
		const was = all.find((v) => v.rev === next.json?.rev);
		return [
			was?.content_hash === want,
			`${r.said}, 3 saves, ${all.length} versions, ${all[0]?.rev === next.json?.rev ? 'NOT ' : ''}newest first`,
		];
	});
	await report.check('upload over a file that was deleted is refused', async () => {
		const made2 = await put('gone.tji', A, 'add');
		const gone = await api('files/delete_v2', { path: `${at}/gone.tji` });
		const r = await put('gone.tji', B, update(made2.json?.rev ?? ''));
		return [gone.ok && r.status === 409, r.said];
	});
	await report.check('text comes back byte for byte, with a name beyond ASCII', async () => {
		const text = `\uFEFF${C}`.replaceAll('\n', '\r\n');
		const up = await put('größe.tji', text, 'add');
		const res = await fetch(`${DBX_CONTENT}/files/download`, {
			method: 'POST',
			headers: { ...auth, 'dropbox-api-arg': inHeader({ path: `${at}/größe.tji` }) },
		});
		const got = new Uint8Array(await res.arrayBuffer());
		const want = new TextEncoder().encode(text);
		return [
			got.length === want.length && got.every((b, i) => b === want[i]),
			`${up.said}, ${got.length} bytes`,
		];
	});
	await report.check('the root of a team', async () => {
		const me = await call(fetch, `${DBX}/users/get_current_account`, {
			method: 'POST',
			headers: auth,
		});
		if (!me.ok) return [false, me.said];
		const info = me.json.root_info;
		if (info?.root_namespace_id === info?.home_namespace_id) return [null, 'no team space'];
		const root = JSON.stringify({ '.tag': 'root', root: info.root_namespace_id });
		const r = await api('files/list_folder', { path: '' }, { 'dropbox-api-path-root': root });
		return [r.ok, `team space, its folders ${r.said}`];
	});
}
