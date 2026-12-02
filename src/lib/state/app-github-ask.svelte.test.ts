// SPDX-License-Identifier: GPL-2.0-or-later
// `AppState.githubAsk` (state/github-ask.ts; T15 review L2): an ask replaced before the lazy sheet has
// mounted is answered no, so that its asker (a Reconnect waiting in the sync controller) never waits for a
// sheet that will not come; clearing it leaves the answer to the sheet, which gave it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Sample } from '../workspace/samples';
import { FakeEngineClient, flush } from '../workspace/testing/fake-engine-client';
import { AppState } from './app.svelte';
import type { GitHubAsk } from './github-ask';

const A: Sample = {
	id: 'one' as Sample['id'],
	label: 'one',
	load: () =>
		Promise.resolve({ entry: 'plan.tjp', files: { 'plan.tjp': 'project p "P" 2026-01-05 +1m\n' } }),
};

let app: AppState | null = null;
afterEach(() => {
	app?.dispose();
	app = null;
});

async function open(): Promise<AppState> {
	app = new AppState({ client: new FakeEngineClient(), samples: [A], confirm: () => true });
	await flush();
	return app;
}

describe('githubAsk', () => {
	it('answers an ask no when another replaces it', async () => {
		const a = await open();
		const first = vi.fn();
		const second = vi.fn();
		const one: GitHubAsk = { mode: 'reconnect', why: 'signed-out', done: first };
		const two: GitHubAsk = { mode: 'open', done: second };
		a.githubAsk = one;
		expect(first).not.toHaveBeenCalled();
		a.githubAsk = two;
		expect(first).toHaveBeenCalledExactlyOnceWith(false);
		expect(a.githubAsk).toBe(two);
		expect(second).not.toHaveBeenCalled();
	});

	it('does not answer when the sheet clears it, or when the same ask is set again', async () => {
		const a = await open();
		const done = vi.fn();
		const ask: GitHubAsk = { mode: 'save', done };
		a.githubAsk = ask;
		a.githubAsk = ask;
		a.githubAsk = null;
		expect(done).not.toHaveBeenCalled();
		expect(a.githubAsk).toBeNull();
	});
});
