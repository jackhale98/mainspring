// SPDX-License-Identifier: GPL-2.0-or-later
// Smoke of the GitHub provider in the page (T8; phase-4.md 7.3, 10.1, 13.3): through `?hooks=github`
// (src/lib/storage/github/github-hook.ts) the page signs in with a token, reads a plan seeded on the
// fake GitHub, commits an edit, and the fake has it; after a reload the sign-in is still there (kept
// in IndexedDB, never in localStorage or the URL) and reads the new head. The sign-in views (T15)
// and sync (T7) come later; the GitHub part of github.spec.ts and the two-device gate spec are
// theirs. Runs on desktop, Pixel 7 and iPhone 14 (WebKit fulfils a 304 as a 200 with the body,
// fake-github.ts; the provider compares heads, so it reads the same).
import type { Page } from '@playwright/test';
import type { GitHubHook } from '../../src/lib/storage/github/github-hook';
import type { GitHubLocation } from '../../src/lib/storage/types';
import { expect, test } from './lib/fixtures';

const TOKEN = 'SECRET-e2e-token-5b1d';
const PLAN =
	'project p "P" 2026-01-05 +1m\ninclude "parts/people.tji"\ntask t "T" { effort 2d allocate r }\n';
const PEOPLE = 'resource r "R"\n';

async function open(page: Page): Promise<void> {
	await page.goto('/app?sample=ui-basic&hooks=github');
	await page.waitForFunction(() => '__mainspringGitHub' in window);
}

type W = { readonly __mainspringGitHub: GitHubHook };

test('signs in with a token, reads a seeded plan, commits an edit that lands on GitHub', async ({
	page,
	github,
}) => {
	github.addToken(TOKEN, { login: 'octo' });
	github.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: {
			'plans/demo/plan.tjp': PLAN,
			'plans/demo/parts/people.tji': PEOPLE,
			'README.md': '# Plans\n',
		},
	});
	const seeded = github.head('octo/plans');
	await open(page);

	const signedIn = await page.evaluate(
		(token) => (window as unknown as W).__mainspringGitHub.signInWithToken(token, 'device'),
		TOKEN,
	);
	expect(signedIn.status).toBe('signed-in');
	expect(JSON.stringify(signedIn)).not.toContain(TOKEN);
	if (signedIn.status !== 'signed-in') return;
	const loc: GitHubLocation = {
		kind: 'github',
		account: signedIn.account.account,
		owner: 'octo',
		repo: 'plans',
		branch: 'main',
		dir: 'plans/demo',
	};

	const read = (l: GitHubLocation) =>
		page.evaluate((x) => (window as unknown as W).__mainspringGitHub.read(x), l);
	const snap = await read(loc);
	expect(snap.revision).toBe(seeded);
	expect(snap.files).toEqual({ 'parts/people.tji': PEOPLE, 'plan.tjp': PLAN });
	expect(snap.author).toBe('octo');

	const edited = PLAN.replace('effort 2d', 'effort 3d');
	const result = await page.evaluate(
		(a) =>
			(window as unknown as W).__mainspringGitHub.write(
				a.loc,
				a.base,
				{ 'plan.tjp': a.text },
				'Plan: effort of T 2d -> 3d',
			),
		{ loc, base: snap.revision, text: edited },
	);
	expect(result).toEqual({ status: 'written', revision: github.head('octo/plans') });
	expect(github.text('octo/plans', 'plans/demo/plan.tjp')).toBe(edited);
	expect(github.text('octo/plans', 'plans/demo/parts/people.tji')).toBe(PEOPLE);
	expect(github.history('octo/plans')).toHaveLength(2);
	expect(github.repo('octo/plans').commit(github.head('octo/plans') ?? '')?.message).toBe(
		'Plan: effort of T 2d -> 3d',
	);
	// Sign-in probed write access with an empty blob (reachable from nothing); then only the edited
	// file was uploaded, and the branch moved without force.
	expect(
		github.requestsOf('createBlob').map((r) => (r.body as { content: string }).content === ''),
	).toEqual([true, false]);
	expect(github.requestsOf('updateRef').map((r) => (r.body as { force: unknown }).force)).toEqual([
		false,
	]);

	// The token: in IndexedDB, nowhere else the page keeps text, never in a URL.
	const kept = await page.evaluate(async (token) => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const r = indexedDB.open('mainspring');
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error);
		});
		const all = await new Promise<unknown[]>((resolve) => {
			const r = db.transaction('credentials').objectStore('credentials').getAll();
			r.onsuccess = () => resolve(r.result);
		});
		db.close();
		const local = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k) ?? ''}`);
		return {
			inIndexedDb: JSON.stringify(all).includes(token),
			inLocalStorage: local.some((l) => l.includes(token)),
			inSession: Object.keys(sessionStorage).some((k) =>
				(sessionStorage.getItem(k) ?? '').includes(token),
			),
			inUrl: location.href.includes(token),
		};
	}, TOKEN);
	expect(kept).toEqual({
		inIndexedDb: true,
		inLocalStorage: false,
		inSession: false,
		inUrl: false,
	});
	for (const r of github.requests) {
		expect(r.url).not.toContain(TOKEN);
		expect(new URL(r.url).origin).toBe('https://api.github.com');
	}

	// After a reload the sign-in is still there and reads the new head.
	await open(page);
	const accounts = await page.evaluate(() =>
		(window as unknown as W).__mainspringGitHub.accounts(),
	);
	expect(accounts.map((a) => [a.login, a.kind, a.keep])).toEqual([['octo', 'token', 'device']]);
	expect(await page.evaluate((l) => (window as unknown as W).__mainspringGitHub.head(l), loc)).toBe(
		github.head('octo/plans'),
	);
	expect((await read(loc)).files['plan.tjp']).toBe(edited);
	// The build has no sign-in relay configured (T10): the device flow is off.
	expect(await page.evaluate(() => (window as unknown as W).__mainspringGitHub.deviceFlow)).toBe(
		false,
	);
});
