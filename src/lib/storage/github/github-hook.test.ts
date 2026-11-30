// SPDX-License-Identifier: GPL-2.0-or-later
// The end-to-end hook (github-hook.ts, `?hooks=github`): installed on the window and removed again;
// it signs in, reads text and commits text through the provider, as the e2e smoke drives it.
import { describe, expect, it } from 'vitest';
import { githubRig, TOKEN } from '../testing/github-rig';
import { GITHUB_HOOK_KEY, installGitHubHook, type GitHubHook } from './github-hook';

function fakeDocument(): { doc: Document; win: Record<string, unknown> } {
	const win: Record<string, unknown> = {};
	return { doc: { defaultView: win } as unknown as Document, win };
}

describe('the GitHub hook', () => {
	it('is installed on the window, and removed by its uninstall', () => {
		const r = githubRig();
		const { doc, win } = fakeDocument();
		const off = installGitHubHook(doc, r.client);
		expect(win[GITHUB_HOOK_KEY]).toBeDefined();
		off();
		expect(win[GITHUB_HOOK_KEY]).toBeUndefined();
	});

	it('signs in with a token, reads text, commits text', async () => {
		const r = githubRig();
		r.gh.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: { 'p/plan.tjp': 'project\ninclude "a.tji"\n', 'p/a.tji': '﻿task a "A"\r\n' },
		});
		r.gh.addToken(TOKEN, { login: 'octo' });
		const { doc, win } = fakeDocument();
		installGitHubHook(doc, r.client);
		const hook = win[GITHUB_HOOK_KEY] as GitHubHook;
		expect(hook.deviceFlow).toBe(true);
		const s = await hook.signInWithToken(TOKEN);
		if (s.status !== 'signed-in') throw new Error(JSON.stringify(s));
		expect(JSON.stringify(s)).not.toContain(TOKEN);
		const loc = r.loc(s.account.account, { dir: 'p' });
		expect(await hook.access(loc)).toBe('granted');
		const snap = await hook.read(loc);
		expect(snap.files).toEqual({
			'a.tji': '﻿task a "A"\r\n',
			'plan.tjp': 'project\ninclude "a.tji"\n',
		});
		const w = await hook.write(loc, snap.revision, { 'a.tji': '﻿task a "A2"\r\n' }, 'Rename A');
		expect(w).toEqual({ status: 'written', revision: r.gh.head('octo/plans') });
		expect(r.gh.text('octo/plans', 'p/a.tji')).toBe('﻿task a "A2"\r\n');
		expect(await hook.head(loc)).toBe(r.gh.head('octo/plans'));
		expect(await hook.planFolders(s.account.account, 'octo', 'plans', 'main')).toEqual([
			{ dir: 'p', plans: ['plan.tjp'] },
		]);
		expect((await hook.accounts()).map((a) => a.login)).toEqual(['octo']);
		await hook.signOut(s.account.account);
		expect(await hook.requestAccess(loc)).toBe('signed-out');
	});
});
