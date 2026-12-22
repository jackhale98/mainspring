// SPDX-License-Identifier: GPL-2.0-or-later
// The issues adapter's reads, `create` and links (github.ts) on the fake GitHub: pages without pull
// requests, answers read again rather than from the HTTP cache, a create sent exactly once, a dropped
// assignee, and `parse` against look-alikes. Moves are in github-moves.test.ts, failures in
// github-errors.test.ts.
import { describe, expect, it } from 'vitest';
import type { Fetch } from '../storage/net';
import { TOKEN } from '../storage/testing/github-rig';
import { asked, issuesRig, ref, REPO } from './testing/issues-rig';
import { dropped, type Issue } from './types';

/** An issue as GitHub's list has it, for answers the fake does not give. */
const raw = (o: object) => ({
	number: 1,
	title: 't',
	body: null,
	state: 'open',
	html_url: 'https://github.com/octo/plans/issues/1',
	updated_at: '2026-01-01T00:00:00Z',
	assignees: [],
	labels: [],
	...o,
});

describe('list', () => {
	it('gives open or closed issues, the last changed first, and never a pull request', async () => {
		const r = await issuesRig();
		r.gh.addIssue(REPO, { title: 'One', body: 'text', assignees: ['ana-dev'] });
		r.gh.addIssue(REPO, { title: 'Two', labels: ['In Progress'] });
		r.gh.addIssue(REPO, { title: 'A pull request', pullRequest: true });
		r.gh.addIssue(REPO, { title: 'Three', closed: true, labels: ['in progress'] });
		await r.host.update(ref(1), { title: 'One again' });
		const open = await r.host.list({ open: true });
		expect(open.next).toBeNull();
		expect(open.items.map((i) => [i.ref.number, i.title, i.status])).toEqual([
			[1, 'One again', 'todo'],
			[2, 'Two', 'doing'],
		]);
		expect(open.items[0]).toEqual({
			ref: { host: 'github', repo: REPO, number: 1 },
			url: 'https://github.com/octo/plans/issues/1',
			title: 'One again',
			body: 'text',
			status: 'todo',
			assignees: [{ login: 'ana-dev' }],
			updatedAt: expect.stringMatching(/^2026-01-01T00:00:\d\dZ$/) as string,
		} satisfies Issue);
		const closed = await r.host.list({ open: false });
		expect(closed.items.map((i) => [i.ref.number, i.status])).toEqual([[4, 'done']]);
	});

	it('pages over 100, counting the pull requests a page had', async () => {
		const r = await issuesRig();
		for (let i = 1; i <= 230; i++) {
			r.gh.addIssue(REPO, { title: `n${i}`, pullRequest: i % 23 === 0 });
		}
		const got: number[] = [];
		const sizes: number[] = [];
		for (let cursor: string | null = '1'; cursor !== null;) {
			const page = await r.host.list(cursor === '1' ? { open: true } : { open: true, cursor });
			sizes.push(page.items.length);
			got.push(...page.items.map((i) => i.ref.number));
			cursor = page.next;
		}
		const all = Array.from({ length: 230 }, (_x, i) => 230 - i).filter((n) => n % 23 !== 0);
		expect(got).toEqual(all);
		expect(sizes).toHaveLength(3);
		expect(Math.max(...sizes)).toBeLessThan(100);
		expect(r.gh.requests.map((x) => x.query)).toEqual(
			['1', '2', '3'].map((page) => ({
				state: 'open',
				sort: 'updated',
				direction: 'desc',
				per_page: '100',
				page,
			})),
		);
	});

	it('reads labels as text or objects, and links only to GitHub', async () => {
		const r = await issuesRig();
		const elsewhere = [
			'javascript:alert(1)',
			'https://github.com.evil.test/octo/plans/issues/1',
			'http://github.com/octo/plans/issues/1',
			undefined,
		];
		const body = [
			raw({ labels: ['bug', 'In-Progress'] }),
			raw({ labels: [{ name: null }, {}, { name: 'in progress' }], assignees: null }),
			raw({ labels: ['in progress'], state: 'closed' }),
			...elsewhere.map((html_url) => raw({ html_url })),
			null,
			{ title: 'no number' },
		];
		r.gh.failNext({ endpoint: 'issues', status: 200, body });
		const { items } = await r.host.list({ open: true });
		expect(items.map((i) => i.status).slice(0, 3)).toEqual(['doing', 'doing', 'done']);
		expect(items).toHaveLength(3 + elsewhere.length);
		expect(new Set(items.map((i) => i.url))).toEqual(
			new Set(['https://github.com/octo/plans/issues/1']),
		);
	});

	it('asks GitHub itself, not the browser’s cache, for every read', async () => {
		const seen: (string | undefined)[] = [];
		const watch =
			(f: Fetch): Fetch =>
			(i, init) => {
				if ((init?.method ?? 'GET') === 'GET') seen.push(init?.cache);
				return f(i, init);
			};
		const r = await issuesRig({ fetch: watch });
		r.gh.addIssue(REPO, { title: 't' });
		seen.length = 0;
		await r.host.about();
		await r.host.list({ open: true });
		await r.host.assignable();
		await r.host.me();
		await r.host.update(ref(1), { status: 'doing' });
		expect(seen).toEqual(Array(5).fill('no-store'));
	});

	it('stops with the reason of an abort', async () => {
		const r = await issuesRig();
		const why = new Error('left');
		await expect(r.host.list({ open: true }, AbortSignal.abort(why))).rejects.toBe(why);
	});
});

describe('the repository and its people', () => {
	it('says whether it is public and has issues', async () => {
		const r = await issuesRig();
		expect(await r.host.about()).toEqual({ public: false, enabled: true });
		const open = await issuesRig({ public: true });
		open.gh.setIssuesEnabled(REPO, false);
		expect(await open.host.about()).toEqual({ public: true, enabled: false });
	});

	it('lists everyone who can be assigned by name, past 100, and says who is signed in', async () => {
		const r = await issuesRig();
		r.gh.setAssignable(REPO, ['zoe', 'Ben', 'ana-dev']);
		expect(await r.host.assignable()).toEqual([
			{ login: 'ana-dev' },
			{ login: 'Ben' },
			{ login: 'zoe' },
		]);
		r.gh.setAssignable(
			REPO,
			Array.from({ length: 130 }, (_x, i) => `p${i}`),
		);
		expect(await r.host.assignable()).toHaveLength(130);
		expect(await r.host.me()).toEqual({ login: 'octo' });
	});
});

describe('create', () => {
	it('sends what there is, and gives the issue as GitHub has it', async () => {
		const r = await issuesRig();
		const one = await r.host.create({ title: ' One ', body: '', assignees: [] });
		expect(one).toMatchObject({ ref: ref(1), title: 'One', body: '', status: 'todo' });
		const two = await r.host.create({ title: 'Two', body: 'b', assignees: ['octo'] });
		expect(two).toMatchObject({ ref: ref(2), body: 'b', assignees: [{ login: 'octo' }] });
		expect(r.gh.requests.map((x) => x.body)).toEqual([
			{ title: ' One ' },
			{ title: 'Two', body: 'b', assignees: ['octo'] },
		]);
	});

	it('shows who GitHub dropped', async () => {
		const r = await issuesRig();
		r.gh.setAssignable(REPO, ['Octo']);
		const people = ['octo', 'ghost'];
		expect(dropped(people, await r.host.create({ title: 't', assignees: people }))).toEqual([
			'ghost',
		]);
		r.may({ contents: 'read' });
		expect(dropped(['octo'], await r.host.create({ title: 't', assignees: ['octo'] }))).toEqual([
			'octo',
		]);
	});

	it('is sent once when its answer is lost, though GitHub made the issue', async () => {
		const lose =
			(f: Fetch): Fetch =>
			async (i, init) => {
				const res = await f(i, init);
				if (String(i).endsWith('/issues')) throw new TypeError('Failed to fetch');
				return res;
			};
		const r = await issuesRig({ fetch: lose });
		await expect(r.host.create({ title: 'Once' })).rejects.toMatchObject({
			error: { kind: 'offline' },
		});
		expect(asked(r)).toEqual(['createIssue']);
		expect(r.gh.issues(REPO).map((i) => i.title)).toEqual(['Once']);
	});

	it.each([
		[500, {}, 'server'],
		[503, { 'retry-after': '1' }, 'server'],
		[403, { 'retry-after': '1' }, 'rate-limited'],
	] as const)('is sent once on a %i with %o', async (status, headers, kind) => {
		const r = await issuesRig();
		r.gh.failNext({ endpoint: 'createIssue', status, headers });
		await expect(r.host.create({ title: 'Once' })).rejects.toMatchObject({ error: { kind } });
		expect(asked(r)).toEqual(['createIssue']);
		expect(r.slept).toEqual([]);
	});
});

describe('links', () => {
	it('leads to an issue, and to the closed ones', async () => {
		const { host } = await issuesRig();
		expect(host.link(ref(12))).toBe('https://github.com/octo/plans/issues/12');
		expect(host.closedLink()).toBe('https://github.com/octo/plans/issues?q=is%3Aissue+is%3Aclosed');
		expect(host.closing(ref(12))).toBe('Closes #12');
		expect(host.closing({ ...ref(12), repo: 'octo/other' })).toBeNull();
		expect(host.caps).toEqual({ assignees: 'many', closesFromCommit: true });
	});

	it.each([
		'https://github.com/octo/plans/issues/12',
		'https://github.com/Octo/PLANS/issues/12',
		'https://github.com/octo/plans/issues/12/',
		'https://github.com/octo/plans/issues/12?notification=1',
		'https://github.com/octo/plans/issues/12#issuecomment-34',
		'https://github.com/octo/plans/issues/12/?a=b#c',
	])('parse takes %s', async (url) => {
		expect((await issuesRig()).host.parse(url)).toEqual(ref(12));
	});

	it.each([
		'',
		'12',
		'#12',
		'octo/plans#12',
		'http://github.com/octo/plans/issues/12',
		'//github.com/octo/plans/issues/12',
		'https://www.github.com/octo/plans/issues/12',
		'https://github.com.evil.test/octo/plans/issues/12',
		'https://evil.test/github.com/octo/plans/issues/12',
		'https://evilgithub.com/octo/plans/issues/12',
		'https://github.com@evil.test/octo/plans/issues/12',
		'https://octo@github.com/octo/plans/issues/12',
		'https://octo:pw@github.com/octo/plans/issues/12',
		'https://github.com:443/octo/plans/issues/12',
		'https://github.com:8443/octo/plans/issues/12',
		'https:\\\\github.com\\octo\\plans\\issues\\12',
		'https://gіthub.com/octo/plans/issues/12', // a Cyrillic letter
		'https://api.github.com/repos/octo/plans/issues/12',
		'https://github.com/octo/other/issues/12',
		'https://github.com/other/plans/issues/12',
		'https://github.com/octo/plans2/issues/12',
		'https://github.com/x/octo/plans/issues/12',
		'https://github.com/octo/plans/../other/issues/12',
		'https://github.com/octo/plans/pull/12',
		'https://github.com/octo/plans/issues',
		'https://github.com/octo/plans/issues/',
		'https://github.com/octo/plans/issues/new',
		'https://github.com/octo/plans/issues/0',
		'https://github.com/octo/plans/issues/012',
		'https://github.com/octo/plans/issues/-1',
		'https://github.com/octo/plans/issues/1.5',
		'https://github.com/octo/plans/issues/1e3',
		'https://github.com/octo/plans/issues/12a',
		'https://github.com/octo/plans/issues/12//',
		'https://github.com/octo/plans/issues/12/events',
		'https://github.com/octo/plans/issues/99999999999999999999',
		' https://github.com/octo/plans/issues/12',
		'https://github.com/octo/plans/issues/12\n',
		'https://github.com/octo/plans/issues/12?a\nb',
		'javascript:alert("https://github.com/octo/plans/issues/12")',
	])('parse refuses %j', async (url) => {
		expect((await issuesRig()).host.parse(url)).toBeNull();
	});
});

it('puts no token in a URL or a log line', async () => {
	const r = await issuesRig();
	await r.host.create({ title: 't' });
	await r.host.update(ref(1), { status: 'doing' });
	await r.host.update(ref(1), { status: 'done' });
	expect(r.logs.length).toBeGreaterThan(5);
	expect(JSON.stringify([r.logs, r.gh.requests.map((x) => x.url)])).not.toContain(TOKEN);
});
