// SPDX-License-Identifier: GPL-2.0-or-later
// What Ctrl or Cmd+S does for a plan (save-key.ts; phase-4.md 11.1, 18.6, 18.11; T14 part two).
import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '../state/app.svelte';
import { storageError } from '../storage/types';
import { planFor, saveFolder, saveKey } from './save-key';
import type { Shown } from './shown';
import type { SaveOptions, SyncOutcome, SyncStatus } from './types';

const ERR = storageError('server', 'x');
const S: Record<string, Shown> = {
	saved: { kind: 'saved', at: 1, revision: 'r' },
	changes: { kind: 'changes', files: 1 },
	working: { kind: 'working', what: 'saving' },
	queued: { kind: 'queued', writes: 1, why: 'offline', retryAt: null },
	conflict: { kind: 'conflict', conflicts: 1 },
	blocked: { kind: 'blocked', errors: 1 },
	review: { kind: 'review', warnings: 1 },
	access: { kind: 'needs-access', access: 'prompt' },
	failedProvider: { kind: 'failed', where: 'provider', error: ERR },
	failedStore: { kind: 'failed', where: 'store', error: ERR },
	readOnly: { kind: 'read-only' },
	browser: { kind: 'browser-only', savedAt: 1 },
	sample: { kind: 'sample' },
};

describe('what the key does', () => {
	it('says where the plan is when it is only in this browser, a sample, or read-only', () => {
		expect(planFor(S['browser']!, 'browser', false)).toBe('panel');
		expect(planFor(S['sample']!, 'browser', false)).toBe('panel');
		expect(planFor(S['readOnly']!, 'github', true)).toBe('panel');
		expect(planFor(S['changes']!, 'folder', false)).toBe('panel');
	});

	it('saves a folder, whatever the check says (18.9), and opens Commit for GitHub', () => {
		for (const name of ['saved', 'changes', 'queued', 'review', 'failedProvider']) {
			expect(planFor(S[name]!, 'folder', true), name).toBe('save');
			expect(planFor(S[name]!, 'github', true), name).toBe('commit');
		}
	});

	it('opens the panel where the person has to act first, and ignores the key while it works', () => {
		for (const name of ['conflict', 'blocked', 'access', 'failedStore']) {
			expect(planFor(S[name]!, 'github', true), name).toBe('panel');
			expect(planFor(S[name]!, 'folder', true), name).toBe('panel');
		}
		expect(planFor(S['working']!, 'github', true)).toBe('ignore');
	});
});

/** A page's app, as much as the key reads and writes. */
function fake(o: {
	status: SyncStatus | null;
	kind?: 'browser' | 'folder' | 'github' | 'onedrive';
	save?: (o?: SaveOptions) => Promise<SyncOutcome>;
}) {
	const say = vi.fn();
	const app = {
		commitOpen: false,
		lossyQuestion: null as null | { files: readonly string[]; answer: (ok: boolean) => void },
		readOnly: false,
		keeping: { keep: { kind: 'stored', at: 1 } },
		sync: o.status
			? {
					status: o.status,
					location:
						o.kind === 'folder'
							? { kind: 'folder', handle: 'h', name: 'n' }
							: o.kind === 'onedrive'
								? { kind: 'onedrive', account: 'a', drive: 'd', folder: 'f', name: 'n' }
								: { kind: 'github', account: 'a', owner: 'o', repo: 'r', branch: 'b', dir: '' },
					save: o.save ?? (() => Promise.resolve({ kind: 'cancelled' } as SyncOutcome)),
				}
			: null,
		edits: { say },
	};
	return { app: app as unknown as AppState & typeof app, say };
}
const synced = (pushed: number): SyncOutcome => ({
	kind: 'synced',
	revision: 'r',
	pulled: false,
	pushed,
});

describe('running the key', () => {
	it('opens the Commit sheet for GitHub, and nothing while it is open', async () => {
		const { app } = fake({ status: { kind: 'changes', files: 1 } });
		const host = { openPanel: vi.fn() };
		expect(await saveKey(app, host)).toBe('commit');
		expect(app.commitOpen).toBe(true);
		expect(await saveKey(app, host)).toBe('ignore');
		expect(host.openPanel).not.toHaveBeenCalled();
	});

	it('opens the panel for a plan with no controller', async () => {
		const { app } = fake({ status: null });
		const host = { openPanel: vi.fn() };
		expect(await saveKey(app, host)).toBe('panel');
		expect(host.openPanel).toHaveBeenCalledTimes(1);
	});

	it('saves a folder and says it, without the panel', async () => {
		const save = vi.fn(() => Promise.resolve(synced(1)));
		const { app, say } = fake({ status: { kind: 'changes', files: 1 }, kind: 'folder', save });
		const host = { openPanel: vi.fn() };
		expect(await saveKey(app, host)).toBe('save');
		expect(save).toHaveBeenCalledTimes(1);
		expect(say).toHaveBeenCalledWith('Saved to the folder.');
		expect(host.openPanel).not.toHaveBeenCalled();
	});

	it('opens the panel when the save needs the person: a conflict, access or a failure', async () => {
		for (const o of [
			{ kind: 'conflict', conflicts: 1 },
			{ kind: 'needs-access', access: 'prompt' },
			{ kind: 'failed', error: ERR },
		] as const) {
			const { app } = fake({
				status: { kind: 'changes', files: 1 },
				kind: 'folder',
				save: () => Promise.resolve(o),
			});
			const host = { openPanel: vi.fn() };
			await saveKey(app, host);
			expect(host.openPanel, o.kind).toHaveBeenCalledTimes(1);
		}
	});
});

describe("a folder's Save and files that are not UTF-8 (18.11)", () => {
	const confirm: SyncOutcome = { kind: 'confirm', version: 1, errors: [], lossy: ['a.tji'] };

	it('asks first, and writes with `anyway` once the person agrees', async () => {
		const save = vi.fn((o?: SaveOptions) => Promise.resolve(o?.anyway ? synced(1) : confirm));
		const { app } = fake({ status: { kind: 'changes', files: 1 }, kind: 'folder', save });
		const done = saveFolder(app);
		await vi.waitFor(() => expect(app.lossyQuestion).not.toBeNull());
		expect(app.lossyQuestion?.files).toEqual(['a.tji']);
		app.lossyQuestion?.answer(true);
		expect(await done).toEqual(synced(1));
		expect(save).toHaveBeenLastCalledWith({ anyway: true });
		expect(app.lossyQuestion).toBeNull();
	});

	it('writes nothing when the person says no', async () => {
		const save = vi.fn(() => Promise.resolve(confirm));
		const { app } = fake({ status: { kind: 'changes', files: 1 }, kind: 'folder', save });
		const done = saveFolder(app);
		await vi.waitFor(() => expect(app.lossyQuestion).not.toBeNull());
		app.lossyQuestion?.answer(false);
		expect(await done).toBeNull();
		expect(save).toHaveBeenCalledTimes(1);
	});
});

describe('a plan in OneDrive or Dropbox (ADR-0028)', () => {
	const error = { severity: 'error' } as never;

	it('is saved, not committed', () => {
		for (const name of ['saved', 'changes', 'queued', 'failedProvider'])
			expect(planFor(S[name]!, 'onedrive', true), name).toBe('save');
	});

	it.each([
		{ kind: 'confirm', version: 1, errors: [error], lossy: [] },
		{ kind: 'confirm', version: 1, errors: [error], lossy: ['a.tji'] },
		{ kind: 'blocked', errors: [error] },
	] as SyncOutcome[])(
		'errors open the panel, and the question about bytes never sends them',
		async (o) => {
			const save = vi.fn(() => Promise.resolve(o));
			const { app } = fake({ status: { kind: 'changes', files: 1 }, kind: 'onedrive', save });
			const host = { openPanel: vi.fn() };
			expect(await saveKey(app, host)).toBe('save');
			expect(host.openPanel).toHaveBeenCalledTimes(1);
			expect(app.lossyQuestion).toBeNull();
			expect(save).toHaveBeenCalledTimes(1);
		},
	);
});
