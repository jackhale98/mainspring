// SPDX-License-Identifier: GPL-2.0-or-later
// The OneDrive and Dropbox trial (scripts/cloud-check/checks.js) against small fakes: a service that does as
// documented passes every check, one that takes an old version is caught, and the report names nobody.
import { describe, expect, it } from 'vitest';
import {
	checkDropbox,
	checkMicrosoft,
	contentHash,
	hostOf,
	Report,
} from '../../scripts/cloud-check/checks.js';

const TOKEN = 'secret-token';
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
	new Response(JSON.stringify(body), { status, headers });
const bytesOf = async (init?: RequestInit): Promise<Uint8Array<ArrayBuffer>> =>
	new Uint8Array(await new Response(init?.body).arrayBuffer());

interface File {
	bytes: Uint8Array<ArrayBuffer>;
	v: number;
	/** The versions before this one, newest first. */
	was?: File | undefined;
}
const history = (f: File | undefined): File[] => (f ? [f, ...history(f.was)] : []);

/** `lax`: it takes any version, as a service that ignores the header would. `keeps`: it has a history. */
function onedrive(lax = false, keeps = true): Fetch {
	const files = new Map<string, File>();
	const sessions: { name: string; tag: string | null }[] = [];
	const item = (name: string, f: File): Record<string, unknown> => ({
		id: `id-${name}`,
		name,
		eTag: `"{x},${f.v}"`,
		cTag: `"c:{x},${f.v}"`,
		'@microsoft.graph.downloadUrl': `https://contoso-my.sharepoint.com/dl?file=${name}`,
	});
	const conflict = (name: string, tag: string | null): Response | null => {
		const f = files.get(name);
		if (lax || !tag || !f || tag === item(name, f)['eTag'] || tag === item(name, f)['cTag'])
			return null;
		return json(412, { error: { code: 'resourceModified', message: 'Ana Alves changed it' } });
	};
	const store = async (name: string, init?: RequestInit): Promise<Response> => {
		const was = keeps ? files.get(name) : undefined;
		const f = { bytes: await bytesOf(init), v: (files.get(name)?.v ?? 0) + 1, was };
		const status = files.has(name) ? 200 : 201;
		files.set(name, f);
		return json(status, item(name, f));
	};
	return async (url, init) => {
		const u = new URL(url);
		const h = new Headers(init?.headers);
		if (u.hostname === 'contoso-my.sharepoint.com') {
			expect(h.get('authorization')).toBeNull();
			const name = u.searchParams.get('file') ?? '';
			const v = u.searchParams.get('v');
			const f = history(files.get(name)).find((x) => v === null || x.v === Number(v));
			if (init?.method !== 'PUT') return new Response(f?.bytes);
			const s = sessions[Number(u.searchParams.get('session'))];
			if (!s) return json(404, {});
			return conflict(s.name, s.tag) ?? store(s.name, init);
		}
		expect(h.get('authorization')).toBe(`Bearer ${TOKEN}`);
		if (u.pathname === '/v1.0/me/drive') return json(200, { driveType: 'business' });
		if (u.pathname.endsWith('/root/children')) return json(201, { id: 'folder' });
		if (u.pathname.includes('/shares/'))
			return json(403, { error: { code: 'accessDenied', message: 'Ben' } });
		if (u.pathname.endsWith('/versions')) {
			const name = /id-([^/]+)/.exec(u.pathname)?.[1] ?? '';
			const at = `https://contoso-my.sharepoint.com/dl?file=${name}&v=`;
			return json(200, {
				value: history(files.get(name)).map((f) => ({
					id: `${f.v}.0`,
					size: f.bytes.length,
					'@microsoft.graph.downloadUrl': at + f.v,
				})),
			});
		}
		if (u.pathname.endsWith('/children'))
			return json(200, { value: [...files].map(([n, f]) => item(n, f)) });
		const [, name = '', what] = /folder:\/([^:]+):\/(\w+)$/.exec(u.pathname) ?? [];
		const tag = h.get('if-match');
		if (what === 'createUploadSession') {
			const refused = conflict(name, tag);
			if (refused) return refused;
			sessions.push({ name, tag });
			const at = `https://contoso-my.sharepoint.com/up?session=${sessions.length - 1}`;
			return json(200, { uploadUrl: at });
		}
		if (u.search.includes('conflictBehavior=fail') && files.has(name))
			return json(409, { error: { code: 'nameAlreadyExists' } });
		return conflict(name, tag) ?? store(name, init);
	};
}

function dropbox(lax = false): Fetch {
	const files = new Map<string, File>();
	let seen = 0;
	let changes = 0;
	const nameOf = (path: unknown): string => String(path).split('/').at(-1) ?? '';
	const clash = (): Response => json(409, { error_summary: 'path/conflict/file/..', error: {} });
	return async (url, init) => {
		const h = new Headers(init?.headers);
		expect(h.get('authorization')).toBe(`Bearer ${TOKEN}`);
		expect(url).not.toContain(TOKEN);
		const route = new URL(url).pathname.replace('/2/', '');
		const header = h.get('dropbox-api-arg');
		const text = header ?? (typeof init?.body === 'string' ? init.body : 'null');
		const arg = JSON.parse(text) as Record<string, unknown> | null;
		const name = nameOf(arg?.['path']);
		const f = files.get(name);
		switch (route) {
			case 'files/create_folder_v2':
				return json(200, { metadata: { id: 'id:folder' } });
			case 'files/upload': {
				const mode = arg?.['mode'] as 'add' | { update: string };
				if (!lax && (mode === 'add' ? f : mode.update !== `r${f?.v}`)) return clash();
				const v = ++changes;
				files.set(name, { bytes: await bytesOf(init), v, was: f });
				return json(200, { rev: `r${v}` });
			}
			case 'files/list_revisions':
				return json(200, {
					is_deleted: false,
					entries: await Promise.all(
						history(f).map(async (x) => ({
							rev: `r${x.v}`,
							content_hash: await contentHash(new TextDecoder().decode(x.bytes)),
						})),
					),
				});
			case 'files/download':
				return new Response(f?.bytes, { headers: { 'dropbox-api-result': '{}' } });
			case 'files/delete_v2':
				files.delete(name);
				return json(200, {});
			case 'files/list_folder':
				seen = changes;
				return json(200, {
					cursor: 'c1',
					entries: [...files].map(([n, x]) => ({ name: n, rev: `r${x.v}` })),
				});
			case 'files/list_folder/continue':
				return json(200, { entries: [...files].filter(([, x]) => x.v > seen) });
			default:
				return json(200, {
					email: 'ana@example.org',
					root_info: { root_namespace_id: '1', home_namespace_id: '2' },
				});
		}
	};
}

const failed = (r: Report): string[] => r.lines.filter((l) => l.ok === false).map((l) => l.name);

describe('the OneDrive and Dropbox trial', () => {
	it('passes a service that does as documented, and names nobody', async () => {
		const ms = new Report();
		const link = 'https://contoso-my.sharepoint.com/:f:/g/personal/ana';
		await checkMicrosoft({ fetch: onedrive(), token: TOKEN, link, report: ms });
		// A shared folder is refused with the small permission: that is an answer, not a mistake.
		expect(failed(ms)).toEqual(['a shared folder with this permission']);
		expect(ms.text()).toContain('- download host: *.sharepoint.com');
		const dbx = new Report();
		await checkDropbox({ fetch: dropbox(), token: TOKEN, report: dbx });
		expect(failed(dbx)).toEqual([]);
		for (const text of [ms.text(), dbx.text()])
			expect(text).not.toMatch(/contoso|\bana\b|Ben|secret|id:folder/i);
	});

	it('catches one that overwrites a version it was not told of', async () => {
		const ms = new Report();
		await checkMicrosoft({ fetch: onedrive(true), token: TOKEN, report: ms });
		expect(failed(ms)).toEqual([
			'simple upload with an old eTag is refused',
			'upload session with an old eTag is refused',
			'upload session, the file changed after its start',
		]);
		expect(ms.text()).toContain('the text REPLACED');
		const dbx = new Report();
		await checkDropbox({ fetch: dropbox(true), token: TOKEN, report: dbx });
		expect(failed(dbx)).toEqual([
			'new file over one that is there is refused',
			// The file has another version than the one the check was given.
			'listing with versions',
			'upload with an old version is refused',
			'upload over a file that was deleted is refused',
		]);
	});

	it('says when a service keeps no history', async () => {
		const ms = new Report();
		await checkMicrosoft({ fetch: onedrive(false, false), token: TOKEN, report: ms });
		expect(failed(ms)).toEqual(['the history has the text a save replaced']);
		expect(ms.text()).toContain('3 saves, 1 versions');
	});

	it('goes on after a request without an answer', async () => {
		const real = dropbox();
		const report = new Report();
		const cut: Fetch = (url, init) =>
			url.endsWith('files/download') ? Promise.reject(new TypeError('Failed')) : real(url, init);
		await checkDropbox({ fetch: cut, token: TOKEN, report });
		expect(report.text()).toContain('NO download, the token as a header: no answer (TypeError)');
		expect(report.text()).toContain('ok the cursor shows the change');
	});

	// 2026-12-30: a full Dropbox gave ten lines of "NO", one of them "the text REPLACED".
	it('stops at a service that is full, and says so', async () => {
		const real = dropbox();
		const report = new Report();
		const full: Fetch = (url, init) =>
			url.endsWith('files/upload')
				? Promise.resolve(json(409, { error_summary: 'path/insufficient_space/..' }))
				: real(url, init);
		await checkDropbox({ fetch: full, token: TOKEN, report });
		expect(failed(report)).toEqual(['new file, the token as a header']);
		expect(report.lines.at(-1)?.got).toContain('this Dropbox is full');
	});

	it('makes the fingerprint as Dropbox does', async () => {
		// sha256(sha256('')), by hand: the published rule for one block.
		expect(await contentHash('')).toBe(
			'5df6e0e2761359d30a8275058e299fcc0381534545f55cf43e41983f5d4c9456',
		);
	});

	it('cuts the part of a host that can be a name', () => {
		expect(hostOf('https://contoso-my.sharepoint.com/a')).toBe('*.sharepoint.com');
		expect(hostOf('https://public.bn1303.files.1drv.com/a')).toBe('*.bn1303.files.1drv.com');
	});
});
