// SPDX-License-Identifier: GPL-2.0-or-later
// The fake GitHub's own behaviour (phase-4.md 13.3): the semantics the provider relies on, as
// GitHub has them. Over 400 lines because it is one `describe` per endpoint group and each case
// is a few lines. A fake that is wrong would make every storage test pass or fail for nothing.
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { GITHUB_API_ORIGIN, SIGN_IN_RELAY } from '../../../src/lib/storage/github/endpoints';
import { FakeGitHub } from './fake-github';
import { blobSha } from './git';
import { push, raw, send } from './testing';

const REPO = 'me/plans';
const P = { owner: 'me', repo: 'plans' };
const RUNS = Number(process.env['FAKE_GITHUB_RUNS'] ?? 200);

let gh: FakeGitHub;
beforeEach(() => {
	gh = new FakeGitHub();
	gh.addToken('me', { login: 'me' });
	gh.seedRepo({ owner: 'me', name: 'plans', files: { 'plan.tjp': 'one\n', 'inc/a.tji': 'a\n' } });
});

const sha = (r: { json: unknown }): string => (r.json as { sha: string }).sha;

describe('credentials and visibility', () => {
	it('answers 401 for no token, an unknown token, a revoked one and an expired one', async () => {
		expect((await send(gh, 'user', {})).status).toBe(401);
		expect((await send(gh, 'user', {}, { token: 'nope' })).status).toBe(401);
		gh.addToken('short', { login: 'me', expiresIn: 60 });
		expect((await send(gh, 'user', {}, { token: 'short' })).status).toBe(200);
		gh.clock.advance(61_000);
		expect((await send(gh, 'user', {}, { token: 'short' })).status).toBe(401);
		gh.expireToken('me');
		expect((await send(gh, 'user', {}, { token: 'me' })).status).toBe(401);
	});

	it('answers 404 for a private repository the token cannot see, 200 once it can', async () => {
		gh.seedRepo({ owner: 'other', name: 'secret', files: { 'a.tjp': 'x' } });
		gh.addToken('narrow', { login: 'me', repos: [REPO] });
		const p = { owner: 'other', repo: 'secret' };
		expect((await send(gh, 'branches', p, { token: 'narrow' })).status).toBe(404);
		expect((await send(gh, 'branches', p, { token: 'me' })).status).toBe(200);
		expect(
			(await send(gh, 'branches', { owner: 'other', repo: 'missing' }, { token: 'me' })).status,
		).toBe(404);
	});

	it('lets any token read a public repository but not write to it without access', async () => {
		gh.seedRepo({ owner: 'other', name: 'pub', private: false, files: { 'a.tjp': 'x' } });
		gh.addToken('narrow', { login: 'me', repos: [REPO] });
		const p = { owner: 'other', repo: 'pub' };
		expect((await send(gh, 'ref', { ...p, ref: 'heads/main' }, { token: 'narrow' })).status).toBe(
			200,
		);
		const w = await send(gh, 'createBlob', p, {
			token: 'narrow',
			body: { content: 'eA==', encoding: 'base64' },
		});
		expect(w.status).toBe(403);
	});

	it('refuses every write with 403 for a token with contents read, and still reads', async () => {
		gh.addToken('ro', { login: 'me', contents: 'read' });
		expect((await send(gh, 'ref', { ...P, ref: 'heads/main' }, { token: 'ro' })).status).toBe(200);
		const body = { content: 'eA==', encoding: 'base64' };
		const w = await send(gh, 'createBlob', P, { token: 'ro', body });
		expect(w.status).toBe(403);
		expect((w.json as { message: string }).message).toMatch(/not accessible/);
		const repos = await send(gh, 'userRepos', {}, { token: 'ro' });
		expect((repos.json as { permissions: { push: boolean } }[])[0]?.permissions.push).toBe(false);
	});

	it('answers 409 on the git endpoints of an empty repository, and lists no branch', async () => {
		gh.seedRepo({ owner: 'me', name: 'fresh', empty: true });
		const p = { owner: 'me', repo: 'fresh' };
		expect((await send(gh, 'branches', p, { token: 'me' })).json).toEqual([]);
		expect((await send(gh, 'ref', { ...p, ref: 'heads/main' }, { token: 'me' })).status).toBe(409);
		expect((await send(gh, 'tree', { ...p, tree_sha: 'main' }, { token: 'me' })).status).toBe(409);
		const w = await send(gh, 'createBlob', p, {
			token: 'me',
			body: { content: 'eA==', encoding: 'base64' },
		});
		expect(w.status).toBe(409);
	});
});

describe('reads', () => {
	it('walks ref, commit and tree to a file, one level at a time and recursively', async () => {
		const ref = await send(gh, 'ref', { ...P, ref: 'heads/main' }, { token: 'me' });
		const head = (ref.json as { object: { sha: string } }).object.sha;
		expect(head).toBe(gh.head(REPO));
		const commit = await send(gh, 'commit', { ...P, commit_sha: head }, { token: 'me' });
		const root = (commit.json as { tree: { sha: string } }).tree.sha;
		const top = await send(gh, 'tree', { ...P, tree_sha: root }, { token: 'me' });
		const entries = (top.json as { tree: { path: string; type: string; mode: string }[] }).tree;
		expect(entries.map((e) => [e.path, e.type, e.mode])).toEqual([
			['inc', 'tree', '040000'],
			['plan.tjp', 'blob', '100644'],
		]);
		const all = await send(
			gh,
			'tree',
			{ ...P, tree_sha: root },
			{ token: 'me', query: { recursive: '1' } },
		);
		expect((all.json as { tree: { path: string }[] }).tree.map((e) => e.path)).toEqual([
			'inc',
			'inc/a.tji',
			'plan.tjp',
		]);
		expect((all.json as { truncated: boolean }).truncated).toBe(false);
	});

	it('takes a commit SHA or a branch name where a tree SHA goes, as GitHub does', async () => {
		const head = gh.head(REPO) ?? '';
		const viaCommit = await send(gh, 'tree', { ...P, tree_sha: head }, { token: 'me' });
		const viaBranch = await send(gh, 'tree', { ...P, tree_sha: 'main' }, { token: 'me' });
		expect(viaCommit.status).toBe(200);
		expect(sha(viaBranch)).toBe(sha(viaCommit));
	});

	it('marks a tree truncated past the limit', async () => {
		const small = new FakeGitHub({ maxTreeEntries: 2 });
		small.addToken('me', { login: 'me' });
		small.seedRepo({ owner: 'me', name: 'plans', files: { a: '1', b: '2', c: '3' } });
		const r = await send(
			small,
			'tree',
			{ ...P, tree_sha: 'main' },
			{ token: 'me', query: { recursive: '1' } },
		);
		const body = r.json as { truncated: boolean; tree: unknown[] };
		expect(body.truncated).toBe(true);
		expect(body.tree).toHaveLength(2);
	});

	it('pages a list with a Link header', async () => {
		for (let i = 0; i < 5; i++) gh.branch(REPO, `b${i}`);
		const first = await send(gh, 'branches', P, { token: 'me', query: { per_page: '2' } });
		expect((first.json as unknown[]).length).toBe(2);
		expect(first.headers.get('link')).toMatch(/rel="next"/);
		const last = await send(gh, 'branches', P, {
			token: 'me',
			query: { per_page: '2', page: '3' },
		});
		expect((last.json as unknown[]).length).toBe(2);
		expect(last.headers.get('link')).not.toMatch(/rel="next"/);
		expect((await send(gh, 'branches', P, { token: 'me' })).headers.get('link')).toBeNull();
	});

	it('answers 404 for an unknown ref, commit and blob', async () => {
		const miss = 'f'.repeat(40);
		expect((await send(gh, 'ref', { ...P, ref: 'heads/nope' }, { token: 'me' })).status).toBe(404);
		expect((await send(gh, 'commit', { ...P, commit_sha: miss }, { token: 'me' })).status).toBe(
			404,
		);
		expect((await send(gh, 'blob', { ...P, file_sha: miss }, { token: 'me' })).status).toBe(404);
	});

	it('reads a branch name with a slash', async () => {
		gh.branch(REPO, 'feature/x');
		const r = await send(gh, 'ref', { ...P, ref: 'heads/feature/x' }, { token: 'me' });
		expect((r.json as { ref: string }).ref).toBe('refs/heads/feature/x');
	});
});

describe('conditional reads and rate limits', () => {
	it('answers 304 to a matching If-None-Match, costs nothing, and 200 once the head moved', async () => {
		const first = await send(gh, 'ref', { ...P, ref: 'heads/main' }, { token: 'me' });
		const etag = first.headers.get('etag') ?? '';
		expect(etag).toMatch(/^W\/"/);
		const used = Number(first.headers.get('x-ratelimit-used'));
		const same = await send(
			gh,
			'ref',
			{ ...P, ref: 'heads/main' },
			{ token: 'me', headers: { 'if-none-match': etag } },
		);
		expect(same.status).toBe(304);
		expect(same.json).toBeNull();
		expect(same.headers.get('etag')).toBe(etag);
		expect(Number(same.headers.get('x-ratelimit-used'))).toBe(used);
		gh.commit(REPO, { files: { 'plan.tjp': 'two\n' } });
		const moved = await send(
			gh,
			'ref',
			{ ...P, ref: 'heads/main' },
			{ token: 'me', headers: { 'if-none-match': etag } },
		);
		expect(moved.status).toBe(200);
		expect(moved.headers.get('etag')).not.toBe(etag);
		expect(Number(moved.headers.get('x-ratelimit-used'))).toBe(used + 1);
	});

	it('sends the rate-limit headers and counts per token', async () => {
		const a = await send(gh, 'user', {}, { token: 'me' });
		expect(a.headers.get('x-ratelimit-limit')).toBe('5000');
		expect(a.headers.get('x-ratelimit-remaining')).toBe('4999');
		expect(Number(a.headers.get('x-ratelimit-reset'))).toBeGreaterThan(gh.clock.now() / 1000);
		gh.addToken('other', { login: 'me' });
		expect(
			(await send(gh, 'user', {}, { token: 'other' })).headers.get('x-ratelimit-remaining'),
		).toBe('4999');
	});

	it('answers the primary limit with 403 and remaining 0 until the window resets', async () => {
		gh.exhaustRateLimit('me');
		const r = await send(gh, 'user', {}, { token: 'me' });
		expect(r.status).toBe(403);
		expect(r.headers.get('x-ratelimit-remaining')).toBe('0');
		expect(r.headers.get('retry-after')).toBeNull();
		gh.clock.advance(3_600_000);
		expect((await send(gh, 'user', {}, { token: 'me' })).status).toBe(200);
	});

	it.each([403, 429] as const)(
		'triggers a secondary limit with %i and retry-after',
		async (status) => {
			gh.rateLimited({ status, retryAfter: 30, endpoint: 'createBlob' });
			const body = { content: 'eA==', encoding: 'base64' };
			const r = await send(gh, 'createBlob', P, { token: 'me', body });
			expect(r.status).toBe(status);
			expect(r.headers.get('retry-after')).toBe('30');
			expect((await send(gh, 'createBlob', P, { token: 'me', body })).status).toBe(201);
		},
	);

	it('fails the next matching call with a chosen status, after an optional skip', async () => {
		gh.failNext({ endpoint: 'user', status: 503, skip: 1, times: 2 });
		const statuses: number[] = [];
		for (let i = 0; i < 4; i++) statuses.push((await send(gh, 'user', {}, { token: 'me' })).status);
		expect(statuses).toEqual([200, 503, 503, 200]);
	});

	it('records requests, lets a test hold one, and fails like a network when offline', async () => {
		await send(gh, 'user', {}, { token: 'me' });
		expect(gh.requestsOf('user')).toHaveLength(1);
		expect(gh.requests[0]).toMatchObject({
			method: 'GET',
			status: 200,
			token: 'me',
			endpoint: 'user',
		});
		gh.setOffline(true);
		await expect(gh.fetch(`${GITHUB_API_ORIGIN}/user`)).rejects.toBeInstanceOf(TypeError);
		gh.setOffline(false);
		await expect(gh.fetch('https://example.com/')).rejects.toBeInstanceOf(TypeError);
		const hold = gh.hold({ endpoint: 'user' });
		let done = false;
		const pending = send(gh, 'user', {}, { token: 'me' }).then((r) => ((done = true), r));
		await hold.arrived;
		expect(done).toBe(false);
		hold.release();
		expect((await pending).status).toBe(200);
	});

	it('answers a CORS preflight and exposes the headers the provider reads', async () => {
		const pre = await gh.fetch(`${GITHUB_API_ORIGIN}/user`, {
			method: 'OPTIONS',
			headers: {
				origin: 'https://app.test',
				'access-control-request-headers': 'authorization,if-none-match',
			},
		});
		expect(pre.status).toBe(204);
		expect(pre.headers.get('access-control-allow-headers')).toMatch(/If-None-Match/i);
		const r = await send(gh, 'user', {}, { token: 'me' });
		expect(r.headers.get('access-control-expose-headers')).toMatch(
			/ETag.*Retry-After.*X-RateLimit-Remaining/s,
		);
	});
});

describe('committing: blob, tree, commit, updateRef', () => {
	it('fast-forwards the branch and keeps every file the edit did not touch', async () => {
		const before = gh.head(REPO);
		const { update, commit } = await push(gh, 'me', REPO, {
			'plan.tjp': 'two\n',
			'new/b.tji': 'b\n',
		});
		expect(update.status).toBe(200);
		expect(gh.head(REPO)).toBe(commit);
		expect(gh.repo(REPO).commit(commit)?.parents).toEqual([before]);
		expect(Object.keys(gh.files(REPO)).sort()).toEqual(['inc/a.tji', 'new/b.tji', 'plan.tjp']);
		expect(gh.text(REPO, 'plan.tjp')).toBe('two\n');
		expect(gh.text(REPO, 'inc/a.tji')).toBe('a\n');
		expect(Object.keys(gh.files(REPO, { dir: 'inc' }))).toEqual(['a.tji']);
		expect(gh.repo(REPO).commit(commit)?.author.name).toBe('me');
	});

	it('refuses a non-fast-forward updateRef with 422 and leaves the branch alone', async () => {
		const base = gh.head(REPO) ?? '';
		const theirs = gh.commit(REPO, { files: { 'plan.tjp': 'theirs\n' } });
		const mine = await push(gh, 'me', REPO, { 'plan.tjp': 'mine\n' }, { base });
		expect(mine.update.status).toBe(422);
		expect((mine.update.json as { message: string }).message).toMatch(/fast forward/);
		expect(gh.head(REPO)).toBe(theirs);
		// Rebased on theirs it is a fast-forward.
		const rebased = await push(gh, 'me', REPO, { 'plan.tjp': 'mine\n' });
		expect(rebased.update.status).toBe(200);
		expect(gh.history(REPO)).toHaveLength(3);
	});

	it('lets a merge commit with both heads as parents fast-forward over theirs', async () => {
		const base = gh.head(REPO) ?? '';
		const theirs = gh.commit(REPO, { files: { 'other.tjp': 'o\n' } });
		const merged = await push(
			gh,
			'me',
			REPO,
			{ 'plan.tjp': 'merged\n' },
			{ base: theirs, parents: [base, theirs] },
		);
		expect(merged.update.status).toBe(200);
		expect(gh.text(REPO, 'other.tjp')).toBe('o\n');
	});

	it('lets two writers race on one ref: one wins, the other gets 422', async () => {
		const base = gh.head(REPO) ?? '';
		const [a, b] = await Promise.all([
			push(gh, 'me', REPO, { 'plan.tjp': 'A\n' }, { base }),
			push(gh, 'me', REPO, { 'plan.tjp': 'B\n' }, { base }),
		]);
		expect([a.update.status, b.update.status].sort()).toEqual([200, 422]);
		const winner = a.update.status === 200 ? a : b;
		expect(gh.head(REPO)).toBe(winner.commit);
	});

	it('lets a held updateRef lose to a commit made while it waited', async () => {
		const base = gh.head(REPO) ?? '';
		const hold = gh.hold({ endpoint: 'updateRef' });
		const mine = push(gh, 'me', REPO, { 'plan.tjp': 'mine\n' }, { base });
		await hold.arrived;
		gh.commit(REPO, { files: { 'plan.tjp': 'theirs\n' } });
		hold.release();
		expect((await mine).update.status).toBe(422);
	});

	it('refuses an updateRef to a missing ref, a missing object, and a malformed body', async () => {
		const upd = (ref: string, body: unknown) =>
			send(gh, 'updateRef', { ...P, ref }, { token: 'me', body });
		const head = gh.head(REPO) ?? '';
		expect((await upd('heads/nope', { sha: head, force: false })).status).toBe(422);
		expect((await upd('heads/main', { sha: 'e'.repeat(40), force: false })).status).toBe(422);
		expect((await upd('heads/main', { force: false })).status).toBe(422);
		expect((await upd('heads/main', { sha: head, force: false })).status).toBe(200);
		expect(
			(
				await raw(gh, 'PATCH', `${GITHUB_API_ORIGIN}/repos/me/plans/git/refs/heads/main`, {
					token: 'me',
				})
			).status,
		).toBe(422);
	});

	it('refuses a commit on a tree or parent that does not exist, and a tree on a missing blob', async () => {
		const head = gh.head(REPO) ?? '';
		const tree = gh.repo(REPO).commit(head)?.tree ?? '';
		const mk = (body: unknown) => send(gh, 'createCommit', P, { token: 'me', body });
		expect((await mk({ message: 'm', tree: 'a'.repeat(40), parents: [head] })).status).toBe(422);
		expect((await mk({ message: 'm', tree, parents: ['a'.repeat(40)] })).status).toBe(422);
		expect((await mk({ message: 'm', tree, parents: [head] })).status).toBe(201);
		const t = await send(gh, 'createTree', P, {
			token: 'me',
			body: {
				base_tree: tree,
				tree: [{ path: 'x', mode: '100644', type: 'blob', sha: 'b'.repeat(40) }],
			},
		});
		expect(t.status).toBe(422);
	});

	it('gives commits distinct SHAs when the same edit is made twice (the clock moves on)', async () => {
		const a = gh.commit(REPO, { files: { x: '1' }, message: 'same' });
		gh.commit(REPO, { files: { x: null }, message: 'undo' });
		const b = gh.commit(REPO, { files: { x: '1' }, message: 'same' });
		expect(a).not.toBe(b);
	});
});

describe('blob bytes', () => {
	const SPECIAL = {
		bom: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('task t "T"\r\n')]),
		crlf: Buffer.from('a\r\nb\r\n\r\n'),
		invalidUtf8: Buffer.from([0xff, 0xfe, 0xc3, 0x28, 0x80, 0x00]),
		empty: Buffer.alloc(0),
		all: Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
		long: Buffer.alloc(1000, 0xab),
	};

	async function roundTrip(data: Uint8Array): Promise<Buffer> {
		const created = await send(gh, 'createBlob', P, {
			token: 'me',
			body: { content: Buffer.from(data).toString('base64'), encoding: 'base64' },
		});
		expect(created.status).toBe(201);
		expect(sha(created)).toBe(blobSha(data));
		const read = await send(gh, 'blob', { ...P, file_sha: sha(created) }, { token: 'me' });
		const body = read.json as { content: string; encoding: string; size: number };
		expect(body.encoding).toBe('base64');
		expect(body.size).toBe(data.length);
		return Buffer.from(body.content, 'base64');
	}

	for (const [name, data] of Object.entries(SPECIAL)) {
		it(`round-trips ${name} exactly`, async () => {
			expect((await roundTrip(data)).equals(data)).toBe(true);
		});
	}

	it('returns base64 with a line break every 60 characters, as GitHub does', async () => {
		const created = await send(gh, 'createBlob', P, {
			token: 'me',
			body: { content: SPECIAL.long.toString('base64'), encoding: 'base64' },
		});
		const read = await send(gh, 'blob', { ...P, file_sha: sha(created) }, { token: 'me' });
		const lines = (read.json as { content: string }).content.split('\n');
		expect(lines[0]).toHaveLength(60);
		expect(lines.at(-1)).toBe('');
	});

	it('accepts base64 that already has line breaks, and refuses what is not base64', async () => {
		const wrapped = SPECIAL.all.toString('base64').replace(/(.{60})/g, '$1\n');
		const ok = await send(gh, 'createBlob', P, {
			token: 'me',
			body: { content: wrapped, encoding: 'base64' },
		});
		expect(sha(ok)).toBe(blobSha(SPECIAL.all));
		const bad = await send(gh, 'createBlob', P, {
			token: 'me',
			body: { content: 'not base64!', encoding: 'base64' },
		});
		expect(bad.status).toBe(422);
	});

	it('round-trips arbitrary bytes (property)', async () => {
		await fc.assert(
			fc.asyncProperty(fc.uint8Array({ maxLength: 400 }), async (data) => {
				expect((await roundTrip(data)).equals(Buffer.from(data))).toBe(true);
			}),
			{ numRuns: RUNS },
		);
	});
});

describe('installations and repositories', () => {
	it('lists installations only for an app token, with the repositories it was given', async () => {
		gh.seedRepo({ owner: 'acme', name: 'wbs', files: { 'a.tjp': 'x' } });
		expect((await send(gh, 'installations', {}, { token: 'me' })).status).toBe(403);
		gh.addToken('app', { login: 'me', kind: 'app', repos: [REPO, 'acme/wbs'] });
		const inst = await send(gh, 'installations', {}, { token: 'app' });
		const list = inst.json as {
			total_count: number;
			installations: { id: number; account: { login: string } }[];
		};
		expect(list.total_count).toBe(2);
		expect(list.installations.map((i) => i.account.login)).toEqual(['acme', 'me']);
		const acme = list.installations[0];
		const repos = await send(
			gh,
			'installationRepos',
			{ installation_id: String(acme?.id) },
			{ token: 'app' },
		);
		expect(
			(repos.json as { repositories: { full_name: string }[] }).repositories.map(
				(r) => r.full_name,
			),
		).toEqual(['acme/wbs']);
		expect(
			(await send(gh, 'installationRepos', { installation_id: '1' }, { token: 'app' })).status,
		).toBe(404);
	});

	it('lists a token its own repositories with default branch and push permission', async () => {
		const r = await send(gh, 'userRepos', {}, { token: 'me' });
		const [repo] = r.json as {
			full_name: string;
			default_branch: string;
			permissions: { push: boolean };
		}[];
		expect(repo).toMatchObject({
			full_name: REPO,
			default_branch: 'main',
			permissions: { push: true },
		});
	});

	it('answers an unknown path with 404', async () => {
		expect((await raw(gh, 'GET', `${GITHUB_API_ORIGIN}/nope`, { token: 'me' })).status).toBe(404);
	});
});

describe('device flow through the relay', () => {
	const relay = (path: string, body: unknown) =>
		raw(gh, 'POST', `${gh.relayOrigin}${path}`, { body });
	const start = async () =>
		(await relay(SIGN_IN_RELAY.deviceCode.path, { client_id: gh.clientId })).json as {
			device_code: string;
			user_code: string;
			verification_uri: string;
			interval: number;
			expires_in: number;
		};
	const poll = async (device_code: string) =>
		(
			await relay(SIGN_IN_RELAY.accessToken.path, {
				client_id: gh.clientId,
				device_code,
				grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
			})
		).json as Record<string, unknown>;

	it('answers pending until the user approves, then hands over tokens that work', async () => {
		const d = await start();
		expect(d).toMatchObject({
			verification_uri: 'https://github.com/login/device',
			interval: 5,
			expires_in: 900,
		});
		expect(d.user_code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
		expect(await poll(d.device_code)).toEqual({ error: 'authorization_pending' });
		expect(gh.device.approve({ login: 'octo', repos: [REPO] })).toBe(d.user_code);
		const t = await poll(d.device_code);
		expect(t).toMatchObject({ token_type: 'bearer', expires_in: 28800 });
		const me = await send(gh, 'user', {}, { token: String(t['access_token']) });
		expect((me.json as { login: string }).login).toBe('octo');
		// The code is single use.
		expect(await poll(d.device_code)).toEqual({ error: 'incorrect_device_code' });
	});

	it('answers slow_down with a longer interval, scripted or for a poll that comes too soon', async () => {
		const d = await start();
		gh.device.script('slow_down');
		expect(await poll(d.device_code)).toEqual({ error: 'slow_down', interval: 10 });
		const strict = new FakeGitHub({ enforceInterval: true });
		const code = (
			await raw(strict, 'POST', `${strict.relayOrigin}${SIGN_IN_RELAY.deviceCode.path}`, {
				body: { client_id: strict.clientId },
			})
		).json as { device_code: string };
		const again = () =>
			raw(strict, 'POST', `${strict.relayOrigin}${SIGN_IN_RELAY.accessToken.path}`, {
				body: {
					client_id: strict.clientId,
					device_code: code.device_code,
					grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
				},
			});
		expect((await again()).json).toEqual({ error: 'authorization_pending' });
		expect((await again()).json).toEqual({ error: 'slow_down', interval: 10 });
		strict.clock.advance(11_000);
		expect((await again()).json).toEqual({ error: 'authorization_pending' });
	});

	it('answers expired_token after the code expires or when told, and access_denied when denied', async () => {
		const a = await start();
		gh.clock.advance(901_000);
		expect(await poll(a.device_code)).toEqual({ error: 'expired_token' });
		const b = await start();
		gh.device.expire(b.user_code);
		expect(await poll(b.device_code)).toEqual({ error: 'expired_token' });
		const c = await start();
		gh.device.deny();
		expect(await poll(c.device_code)).toEqual({ error: 'access_denied' });
	});

	it('plays a script of outcomes in order, then lets the flow decide', async () => {
		const d = await start();
		gh.device.script('pending', 'slow_down', 'success');
		expect(await poll(d.device_code)).toEqual({ error: 'authorization_pending' });
		expect(await poll(d.device_code)).toMatchObject({ error: 'slow_down' });
		expect(await poll(d.device_code)).toHaveProperty('access_token');
	});

	it('refreshes once with a rotating refresh token', async () => {
		const d = await start();
		gh.device.approve({ login: 'octo' });
		const t = await poll(d.device_code);
		const refresh = (rt: string) =>
			relay(SIGN_IN_RELAY.accessToken.path, {
				client_id: gh.clientId,
				refresh_token: rt,
				grant_type: 'refresh_token',
			});
		const r1 = (await refresh(String(t['refresh_token']))).json as Record<string, unknown>;
		expect(r1['access_token']).not.toBe(t['access_token']);
		expect((await refresh(String(t['refresh_token']))).json).toEqual({
			error: 'bad_refresh_token',
		});
		expect((await send(gh, 'user', {}, { token: String(r1['access_token']) })).status).toBe(200);
		gh.expireToken(String(r1['access_token']));
		expect((await send(gh, 'user', {}, { token: String(r1['access_token']) })).status).toBe(401);
	});

	it('refuses a wrong client id and an unsupported grant, still with status 200', async () => {
		const bad = await relay(SIGN_IN_RELAY.deviceCode.path, { client_id: 'other' });
		expect(bad.status).toBe(200);
		expect(bad.json).toEqual({ error: 'incorrect_client_credentials' });
		const g = await relay(SIGN_IN_RELAY.accessToken.path, {
			client_id: gh.clientId,
			grant_type: 'password',
		});
		expect(g.json).toEqual({ error: 'unsupported_grant_type' });
	});

	it('records the relay calls and can fail them', async () => {
		gh.failNext({ endpoint: 'deviceCode', status: 502 });
		expect((await relay(SIGN_IN_RELAY.deviceCode.path, { client_id: gh.clientId })).status).toBe(
			502,
		);
		await start();
		expect(gh.requestsOf('deviceCode')).toHaveLength(2);
	});
});
