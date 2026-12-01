// SPDX-License-Identifier: GPL-2.0-or-later
// The page's one GitHub client (github-shared.ts, github-client.ts "One client per page"): made once
// and shared by sync, the sign-in views and the hook, or the one a test gives.
import { describe, expect, it } from 'vitest';
import { githubRig } from '../testing/github-rig';
import { githubClient } from './github-shared';

describe('githubClient', () => {
	it('is one instance for the page, replaced by the one a test gives', () => {
		const a = githubClient();
		expect(githubClient()).toBe(a);
		const mine = githubRig().client;
		expect(githubClient(mine)).toBe(mine);
		expect(githubClient()).toBe(mine);
	});
});
