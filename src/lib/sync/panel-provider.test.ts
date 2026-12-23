// SPDX-License-Identifier: GPL-2.0-or-later
// What the Sync panel offers a plan at a folder or on GitHub (panel.ts; T14 part two): the buttons per
// state and place, the sentences that name the provider, the Saving row, the queue's rows and what a
// tap leaves as a note.
import { describe, expect, it } from 'vitest';
import { storageError } from '../storage/types';
import {
	actionsOf,
	formatTime,
	queueRows,
	reconnectLabel,
	resultNote,
	savingLine,
	sentenceOf,
	type PanelAction,
	type PlaceKind,
} from './panel';
import type { Shown } from './shown';
import type { SyncOutcome } from './types';

const ERR = storageError('server', 'x');
const states: Record<string, Shown> = {
	saved: { kind: 'saved', at: 1, revision: 'r' },
	changes: { kind: 'changes', files: 2 },
	working: { kind: 'working', what: 'pulling' },
	offline: { kind: 'queued', writes: 1, why: 'offline', retryAt: null },
	signIn: { kind: 'queued', writes: 1, why: 'needs-access', retryAt: null },
	retrying: { kind: 'queued', writes: 1, why: 'retrying', retryAt: 5_000 },
	conflict: { kind: 'conflict', conflicts: 2 },
	blocked: { kind: 'blocked', errors: 1 },
	review: { kind: 'review', warnings: 1 },
	access: { kind: 'needs-access', access: 'signed-out' },
	failedProvider: { kind: 'failed', where: 'provider', error: ERR },
	failedStore: { kind: 'failed', where: 'store', error: ERR },
	readOnly: { kind: 'read-only' },
	browserOnly: { kind: 'browser-only', savedAt: 1 },
	sample: { kind: 'sample' },
};
const of = (name: keyof typeof states, place: PlaceKind, readOnly = false): PanelAction[] => [
	...actionsOf(states[name]!, readOnly, place),
];

describe('the buttons of a plan at GitHub', () => {
	it('commits what changed and syncs; waits to be signed in again before sending', () => {
		expect(of('changes', 'github')).toEqual(['commit', 'sync']);
		expect(of('saved', 'github')).toEqual(['sync']);
		expect(of('failedProvider', 'github')).toEqual(['commit', 'sync']);
		expect(of('offline', 'github')).toEqual(['commit', 'sync']);
		expect(of('retrying', 'github')).toEqual(['commit', 'sync']);
		expect(of('signIn', 'github')).toEqual(['reconnect', 'commit', 'sync']);
		expect(of('access', 'github')).toEqual(['reconnect']);
	});

	it('resolves a conflict, accepts a review, and offers no commit for a merge that is blocked (18.9)', () => {
		expect(of('conflict', 'github')).toEqual(['resolve']);
		expect(of('review', 'github')).toEqual(['accept-review', 'sync']);
		expect(of('blocked', 'github')).toEqual(['sync']);
		expect(of('blocked', 'github')).not.toContain('commit');
	});

	it('offers nothing while it works, and nothing from a store failure', () => {
		expect(of('working', 'github')).toEqual([]);
		expect(of('failedStore', 'github')).toEqual(['copy-text']);
	});
});

describe('the buttons of a plan in a folder', () => {
	it('saves what changed and checks the folder', () => {
		expect(of('changes', 'folder')).toEqual(['save', 'sync']);
		expect(of('saved', 'folder')).toEqual(['sync']);
		expect(of('failedProvider', 'folder')).toEqual(['save', 'sync']);
		expect(of('access', 'folder')).toEqual(['reconnect']);
		expect(of('conflict', 'folder')).toEqual(['resolve']);
	});
});

describe('where no provider is', () => {
	it('a plan in this browser has none of them, and a read-only tab only takes the plan', () => {
		for (const name of Object.keys(states)) {
			expect(of(name, 'browser'), name).not.toEqual(
				expect.arrayContaining(['save' as PanelAction]),
			);
		}
		expect(of('changes', 'browser')).toEqual([]);
		expect(of('readOnly', 'github', true)).toEqual(['open-here']);
		expect(of('changes', 'folder', true)).toEqual(['open-here']);
	});
});

describe('the sentences that name the provider', () => {
	it('names GitHub or the folder in a conflict', () => {
		expect(sentenceOf(states['conflict']!, 'github')).toContain('GitHub');
		expect(sentenceOf(states['conflict']!, 'folder')).toContain('folder');
	});

	it('says when the retry comes, while it is still to come', () => {
		const at = new Date(2026, 5, 15, 10, 42).getTime();
		const s: Shown = { kind: 'queued', writes: 1, why: 'retrying', retryAt: at };
		expect(sentenceOf(s, 'github', at - 60_000)).toContain(formatTime(at));
		// Once it has passed, the general sentence.
		expect(sentenceOf(s, 'github', at + 1)).toBe(sentenceOf({ ...s, retryAt: null }, 'github'));
	});

	it('says a provider failure by what it was, and the general one otherwise', () => {
		const failed = (k: Parameters<typeof storageError>[0]): Shown => ({
			kind: 'failed',
			where: 'provider',
			error: storageError(k, 'x'),
		});
		expect(sentenceOf(failed('rate-limited'))).toContain('limiting');
		expect(sentenceOf(failed('permission'))).toContain('cannot change');
		expect(sentenceOf(failed('server'))).toBe(sentenceOf(failed('offline')));
	});

	it('labels Reconnect by what the place needs', () => {
		expect(reconnectLabel('prompt')).toBe('Allow access to the folder');
		expect(reconnectLabel('signed-out')).toBe('Reconnect');
	});
});

describe('the Saving row', () => {
	it('says how each place is saved, and says nothing for this browser', () => {
		expect(savingLine({ kind: 'browser' })).toBeNull();
		expect(savingLine({ kind: 'folder', handle: 'h', name: 'n' })).toContain('press Save');
		expect(savingLine({ kind: 'folder', handle: 'h', name: 'n', autoSave: true })).toContain(
			'Automatically',
		);
		expect(savingLine({ kind: 'folder', handle: 'h', name: 'n', autoSave: false })).toContain(
			'press Save',
		);
		expect(
			savingLine({ kind: 'github', account: 'a', owner: 'o', repo: 'r', branch: 'b', dir: '' }),
		).toContain('commit');
	});
});

describe('the queue as rows', () => {
	it('lists the first line of each message, oldest first, with its time and files', () => {
		const now = Date.UTC(2026, 5, 15, 12, 0);
		const rows = queueRows(
			[
				{
					id: 'a',
					createdAt: now - 60_000,
					message: 'Longer X\n\nbody',
					changed: new Set(['p', 'q']),
				},
				{ id: 'b', createdAt: now - 1_000, message: null, changed: new Set(['p']) },
			],
			now,
			'en-GB',
		);
		expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
		expect(rows[0]?.subject).toBe('Longer X');
		expect(rows[0]?.meta).toContain('2 files');
		expect(rows[1]?.meta).toContain('1 file');
		// A write without a message still has a name in the list.
		expect(rows[1]?.subject).not.toBe('');
	});
});

describe('what a tap leaves as a note', () => {
	const synced = (pulled: boolean, pushed: number): SyncOutcome => ({
		kind: 'synced',
		revision: 'r',
		pulled,
		pushed,
	});

	it('says how a Save, a Sync and a Reconnect came out', () => {
		expect(resultNote(synced(false, 1), 'folder', 'save')).toBe('Saved to the folder.');
		expect(resultNote(synced(false, 0), 'folder', 'save')).toBe('Already up to date.');
		expect(resultNote(synced(false, 1), 'github', 'save')).toBe('Committed and pushed to GitHub.');
		expect(resultNote(synced(true, 0), 'github', 'sync')).toBe('Got the latest changes.');
		expect(resultNote(synced(false, 0), 'github', 'sync')).toBe('Already up to date.');
		expect(resultNote(synced(false, 0), 'github', 'reconnect')).toBe('Connected again.');
		expect(resultNote({ kind: 'needs-access', access: 'signed-out' }, 'github', 'reconnect')).toBe(
			'Still not connected.',
		);
	});

	it('says what was kept in the queue, and nothing where the state already says it', () => {
		expect(resultNote({ kind: 'queued', writes: 1, why: 'offline' }, 'github', 'save')).toContain(
			'back online',
		);
		expect(resultNote({ kind: 'conflict', conflicts: 1 }, 'github', 'sync')).toContain('conflicts');
		expect(resultNote({ kind: 'needs-access', access: 'prompt' }, 'folder', 'save')).toBeNull();
		expect(resultNote({ kind: 'blocked', errors: [] }, 'github', 'save')).toBeNull();
	});
});

describe('the buttons of a plan in OneDrive or Dropbox', () => {
	it("are a folder's: Save, never Commit", () => {
		for (const place of ['onedrive', 'dropbox'] as const) {
			expect(of('changes', place)).toEqual(['save', 'sync']);
			expect(of('offline', place)).toEqual(['save', 'sync']);
			expect(of('signIn', place)).toEqual(['reconnect', 'save', 'sync']);
			expect(of('conflict', place)).toEqual(['resolve']);
			expect(of('blocked', place)).not.toContain('commit');
		}
	});
});
