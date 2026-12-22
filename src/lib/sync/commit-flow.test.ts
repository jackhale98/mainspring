// SPDX-License-Identifier: GPL-2.0-or-later
// What the Commit sheet holds and does (commit-flow.svelte.ts; phase-4.md 11.1, 18.9; T14 part two
// review B1, L2, L3): a draft for exactly the text it commits, taken again when the text moves; an
// edited message kept; the commit passes the version shown; and what each answer comes to.
import { describe, expect, it, vi } from 'vitest';
import { storageError } from '../storage/types';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import { CommitFlow, type CommitApp } from './commit-flow.svelte';
import type { CommitDraft, SaveOptions, SyncController, SyncOutcome } from './types';

const diag = (): TjpDiagnostic => ({
	file: 'plan.tjp',
	from: 0,
	to: 1,
	severity: 'error',
	source: 'engine',
	messageId: 'm',
	message: 'm',
	hint: null,
	scenario: null,
	precision: 'line',
	line: 1,
	column: 1,
	revision: 1,
	stale: false,
});

/** A page: a workspace at a version the test moves, and a controller that drafts for it. */
function rig(
	o: {
		files?: (v: number) => string[];
		ok?: boolean;
		save?: SyncOutcome;
		duringSave?: () => void;
		closable?: (v: number) => CommitDraft['closable'];
	} = {},
) {
	let version = 1;
	const listeners = new Set<() => void>();
	const saves: SaveOptions[] = [];
	const say = vi.fn();
	const draft = vi.fn((): Promise<CommitDraft | null> =>
		Promise.resolve({
			version,
			files: o.files ? o.files(version) : [`f${version}.tjp`],
			texts: new Map(),
			readded: [],
			message: { subject: `Edit v${version}`, body: '' },
			ok: o.ok ?? true,
			errors: o.ok === false ? [diag()] : [],
			merge: false,
			closable: o.closable?.(version) ?? [],
		}),
	);
	const sync = {
		draft,
		review: null,
		location: { kind: 'github' },
		save: (s?: SaveOptions) => {
			saves.push(s ?? {});
			o.duringSave?.();
			return Promise.resolve(
				o.save ?? ({ kind: 'synced', revision: 'r', pulled: false, pushed: 1 } as SyncOutcome),
			);
		},
		reconnect: () => Promise.resolve({ kind: 'synced', revision: 'r', pulled: false, pushed: 0 }),
	};
	const app = {
		sync: sync as unknown as SyncController,
		readOnly: false,
		commitOpen: true,
		conflictOpen: false,
		commitAsk: null,
		workspace: {
			snapshot: () => ({ version }),
			subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
		},
		edits: { say },
	} as unknown as CommitApp;
	return {
		app,
		saves,
		say,
		draft,
		/** The text moves on, as a field applied, an undo or a merge does. */
		move() {
			version++;
			for (const f of [...listeners]) f();
		},
		moveQuietly() {
			version++;
		},
	};
}

describe('the draft', () => {
	it('is taken for the text now, with its generated message', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		expect(f.mode.kind).toBe('checking');
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		expect(f.message).toBe('Edit v1');
		expect(f.mode).toEqual({ kind: 'ready', merge: false });
		f.stop();
	});

	it('is taken again when the text moves while the sheet is open, and the message follows (B1)', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		r.move();
		await vi.waitFor(() => expect(f.draft?.version).toBe(2));
		expect(f.message).toBe('Edit v2');
		expect(f.draft?.files).toEqual(['f2.tjp']);
		expect(f.renewed).toBe(true);
		f.stop();
	});

	it('keeps a message the person edited', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		f.message = 'Mine';
		f.edit();
		r.move();
		await vi.waitFor(() => expect(f.draft?.version).toBe(2));
		expect(f.message).toBe('Mine');
		f.stop();
	});

	it('takes another when the text moved during the check', async () => {
		const r = rig();
		let first = true;
		r.draft.mockImplementationOnce(async () => {
			const d: CommitDraft = {
				version: 1,
				files: ['f1.tjp'],
				texts: new Map(),
				readded: [],
				message: { subject: 'Edit v1', body: '' },
				ok: true,
				errors: [],
				merge: false,
				closable: [],
			};
			if (first) {
				first = false;
				r.moveQuietly();
			}
			return d;
		});
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(2));
		f.stop();
	});

	it('says nothing to commit with no message, and no "Edit 0 files"', async () => {
		const r = rig({ files: () => [] });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft).not.toBeNull());
		expect(f.mode.kind).toBe('nothing');
		expect(f.message).toBe('');
		expect(f.enabled).toBe(false);
		f.stop();
	});
});

describe('the box that closes an issue', () => {
	const opened = async (closable: (v: number) => CommitDraft['closable']) => {
		const r = rig({ closable });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		return { r, f };
	};
	const one = [{ number: 1, task: 'A' }];

	it('takes its line along when the task is no longer done, and leaves what was typed', async () => {
		const { r, f } = await opened((v) => (v === 1 ? one : []));
		f.message = 'Mine. Fixes #2';
		f.edit();
		f.close(1, true);
		r.move();
		await vi.waitFor(() => expect(f.draft?.version).toBe(2));
		expect(f.message).toBe('Mine. Fixes #2');
		f.stop();
	});

	it('stays ticked over a sign-in that leaves the page, and the message still follows the plan', async () => {
		const { r, f } = await opened(() => one);
		f.close(1, true);
		let kept: string | null = null;
		const sync = r.app.sync as unknown as { reconnect: () => Promise<unknown> };
		sync.reconnect = () => {
			kept = r.app.commitText ?? null;
			return Promise.resolve({ kind: 'nothing' });
		};
		await f.reconnect();
		f.stop();
		r.app.commitText = kept;
		const back = new CommitFlow(r.app);
		back.start();
		await vi.waitFor(() => expect(back.draft?.version).toBe(1));
		expect(back.message).toBe('Edit v1\n\nCloses #1');
		back.stop();
	});
});

describe('Commit', () => {
	it('passes the version it showed, and closes when the commit landed', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		await f.send(false);
		expect(r.saves).toEqual([{ message: 'Edit v1', version: 1 }]);
		expect(r.app.commitOpen).toBe(false);
		expect(r.say).toHaveBeenCalledWith('Committed and pushed to GitHub.');
		f.stop();
	});

	it('shows a new draft instead of committing when the text moved since the one shown', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		r.moveQuietly();
		await f.send(false);
		expect(r.saves).toEqual([]);
		expect(f.draft?.version).toBe(2);
		expect(r.app.commitOpen).toBe(true);
		f.stop();
	});

	it('does the same when the controller finds the version moved meanwhile (changed)', async () => {
		let move = (): void => undefined;
		const r = rig({ save: { kind: 'changed', version: 2 }, duringSave: () => move() });
		move = r.moveQuietly;
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		await f.send(false);
		expect(r.saves).toHaveLength(1);
		expect(f.draft?.version).toBe(2);
		expect(r.app.commitOpen).toBe(true);
		expect(f.step).toBe('edit');
		f.stop();
	});

	it('is Commit anyway for errors, sent at once because the errors were on screen (18.9)', async () => {
		const r = rig({ ok: false });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft).not.toBeNull());
		expect(f.mode).toEqual({ kind: 'anyway', errors: 1 });
		expect(f.label).toBe('Commit anyway');
		await f.send(false);
		expect(r.saves).toHaveLength(1);
		f.stop();
	});

	it('asks, naming the files, when a commit needs an answer the sheet did not show', async () => {
		const r = rig({ save: { kind: 'confirm', version: 1, errors: [], lossy: ['a.tji'] } });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		await f.send(false);
		expect(f.step).toBe('ask');
		expect(f.ask?.lossy).toEqual(['a.tji']);
		f.stop();
	});

	it('words a failure, and a lost sign-in with Reconnect', async () => {
		const r = rig({ save: { kind: 'failed', error: storageError('rate-limited', 'x') } });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft).not.toBeNull());
		await f.send(false);
		expect(f.problem?.text).toContain('limiting');
		const g = rig({ save: { kind: 'needs-access', access: 'signed-out' } });
		const h = new CommitFlow(g.app);
		h.start();
		await vi.waitFor(() => expect(h.draft).not.toBeNull());
		await h.send(false);
		expect(h.problem?.reconnect).toBe(true);
		f.stop();
		h.stop();
	});

	it('offers Reconnect for an account that cannot reach the repository too (T15 review L1)', async () => {
		const g = rig({ save: { kind: 'needs-access', access: 'denied' } });
		const h = new CommitFlow(g.app);
		h.start();
		await vi.waitFor(() => expect(h.draft).not.toBeNull());
		await h.send(false);
		expect(h.problem?.reconnect).toBe(true);
		expect(h.problem?.text).toContain('Reconnect');
		h.stop();
	});
});

describe('a sign-in that leaves the page (phase-4.md 45)', () => {
	it('hands the typed message over, and opens with it again', async () => {
		const g = rig({ save: { kind: 'needs-access', access: 'signed-out' } });
		const h = new CommitFlow(g.app);
		h.start();
		await vi.waitFor(() => expect(h.draft).not.toBeNull());
		h.message = 'My words';
		h.edit();
		const during: unknown[] = [];
		const sync = g.app.sync as unknown as { reconnect: () => Promise<unknown> };
		sync.reconnect = () => {
			during.push(g.app.commitText);
			return Promise.resolve({ kind: 'synced' });
		};
		await h.reconnect();
		expect(during).toEqual(['My words']);
		expect(g.app.commitText).toBeNull();
		h.stop();

		g.app.commitText = 'My words';
		const again = new CommitFlow(g.app);
		again.start();
		await vi.waitFor(() => expect(again.draft).not.toBeNull());
		expect(again.message).toBe('My words');
		expect(g.app.commitText).toBeNull();
		again.stop();
	});
});

describe('a question the panel got (M2)', () => {
	it('after Back, Commit asks again; only the question’s own answer sends', async () => {
		const r = rig();
		(r.app as { commitAsk: unknown }).commitAsk = { errors: [], lossy: ['a.tji'] };
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		f.back();
		expect(f.step).toBe('edit');
		await f.send(false);
		expect(f.step).toBe('ask');
		expect(r.saves).toEqual([]);
		await f.send(true, true);
		expect(r.saves).toEqual([{ message: 'Edit v1', anyway: true, version: 1 }]);
		f.stop();
	});

	it('opens on it, once, and Back goes to the ordinary view', async () => {
		const r = rig();
		(r.app as { commitAsk: unknown }).commitAsk = { errors: [], lossy: ['a.tji'] };
		const f = new CommitFlow(r.app);
		f.start();
		expect(f.step).toBe('ask');
		expect(f.ask?.lossy).toEqual(['a.tji']);
		expect(r.app.commitAsk).toBeNull();
		f.stop();
		f.start();
		expect(f.step).toBe('edit');
		f.stop();
	});
});

describe('what the sheet cannot do', () => {
	it('says a check that did not finish is not "1 error" (L3)', async () => {
		const r = rig({ ok: false });
		r.draft.mockImplementationOnce(() =>
			Promise.resolve({
				version: 1,
				files: ['plan.tjp'],
				texts: new Map(),
				readded: [],
				message: { subject: 's', body: '' },
				ok: false,
				errors: [],
				merge: false,
				closable: [],
			}),
		);
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft).not.toBeNull());
		expect(f.mode).toEqual({ kind: 'anyway', errors: 0 });
		expect(f.checkLine).toContain('did not finish');
		f.stop();
	});

	it('is gone, and does nothing, when this tab no longer holds the plan (L2)', async () => {
		const r = rig();
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft?.version).toBe(1));
		(r.app as { sync: unknown }).sync = null;
		expect(f.gone).toBe(true);
		expect(f.enabled).toBe(false);
		await f.send(false);
		expect(r.saves).toEqual([]);
		f.stop();
	});

	it('hands conflicts to the conflict view and closes', async () => {
		const r = rig({ save: { kind: 'conflict', conflicts: 1 } });
		const f = new CommitFlow(r.app);
		f.start();
		await vi.waitFor(() => expect(f.draft).not.toBeNull());
		await f.send(false);
		expect(r.app.conflictOpen).toBe(true);
		expect(r.app.commitOpen).toBe(false);
		f.stop();
	});
});
