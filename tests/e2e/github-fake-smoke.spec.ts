// SPDX-License-Identifier: GPL-2.0-or-later
// Smoke for the fake GitHub and the network guard (phase-4.md 13.3, T9): the fake answers a
// cross-origin fetch from a page (CORS preflight, the headers the provider reads, a conditional
// 304), a request to any other host is blocked and recorded, and two contexts share one GitHub.
// It loads one static file of the app, so it measures nothing but the wiring.
import type { Page } from '@playwright/test';
import { expect, test } from './lib/fixtures';

const API = 'https://api.github.com';

test.beforeEach(async ({ page, github }) => {
	github.addToken('tok', { login: 'octo' });
	github.seedRepo({ owner: 'octo', name: 'plans', files: { 'plan.tjp': 'one\n' } });
	await page.goto('/favicon.svg');
});

const head = (p: Page): Promise<string> =>
	p.evaluate(async (api) => {
		const r = await fetch(`${api}/repos/octo/plans/git/ref/heads/main`, {
			headers: { authorization: 'Bearer tok' },
		});
		return ((await r.json()) as { object: { sha: string } }).object.sha;
	}, API);

test('a page reads the fake GitHub across origins, with a conditional 304', async ({
	page,
	github,
	browserName,
}) => {
	const first = await page.evaluate(async (api) => {
		const r = await fetch(`${api}/repos/octo/plans/git/ref/heads/main`, {
			headers: {
				authorization: 'Bearer tok',
				accept: 'application/vnd.github+json',
				'x-github-api-version': '2022-11-28',
			},
		});
		return {
			status: r.status,
			etag: r.headers.get('etag'),
			remaining: r.headers.get('x-ratelimit-remaining'),
			body: (await r.json()) as { object: { sha: string } },
		};
	}, API);
	expect(first.status).toBe(200);
	expect(first.remaining).toBe('4999');
	expect(first.body.object.sha).toBe(github.head('octo/plans'));

	const again = await page.evaluate(
		async ([api, etag]) => {
			const r = await fetch(`${api}/repos/octo/plans/git/ref/heads/main`, {
				headers: { authorization: 'Bearer tok', 'if-none-match': etag ?? '' },
			});
			return { status: r.status, text: await r.text() };
		},
		[API, first.etag] as const,
	);
	// Playwright's WebKit cannot fulfill a 304: the page gets the full body there (fake-github.ts
	// HandleOptions), while the fake's own log says 304 everywhere.
	if (browserName === 'webkit') expect(again.status).toBe(200);
	else expect(again).toEqual({ status: 304, text: '' });
	expect(github.requestsOf('ref').map((r) => r.status)).toEqual([200, 304]);
});

test('a request to any other host is blocked and recorded', async ({ page, guard }) => {
	const outcome = await page.evaluate(() =>
		fetch('https://example.org/x').then(
			() => 'reached',
			() => 'blocked',
		),
	);
	expect(outcome).toBe('blocked');
	expect(guard.take()).toEqual(['GET https://example.org/x']);
});

test('the fake can go offline: the page sees a network error, not a violation', async ({
	page,
	guard,
	github,
}) => {
	github.setOffline(true);
	const outcome = await page.evaluate(
		(api) =>
			fetch(`${api}/user`).then(
				() => 'answered',
				() => 'network error',
			),
		API,
	);
	expect(outcome).toBe('network error');
	expect(guard.violations).toEqual([]);
});

test('two devices see one GitHub', async ({ page, github, newDevice }) => {
	const other = await newDevice();
	await other.page.goto('/favicon.svg');
	expect(await head(other.page)).toBe(await head(page));
	const theirs = github.commit('octo/plans', { files: { 'plan.tjp': 'two\n' } });
	expect(await head(other.page)).toBe(theirs);
	expect(await head(page)).toBe(theirs);
});
