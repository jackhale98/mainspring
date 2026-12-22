// SPDX-License-Identifier: GPL-2.0-or-later
// What the Commit sheet offers and does with the answer (commit-view.ts; phase-4.md 18.9, 26; T14 part two).
import { describe, expect, it } from 'vitest';
import { storageError } from '../storage/types';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import { modeOf, nextOf, type CommitMode } from './commit-view';
import type { CommitDraft, MergeReview, SyncOutcome } from './types';

const diag = (severity: 'error' | 'warning' = 'error'): TjpDiagnostic => ({
	file: 'plan.tjp',
	from: 0,
	to: 1,
	severity,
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

const draft = (over: Partial<CommitDraft> = {}): CommitDraft => ({
	version: 4,
	files: ['plan.tjp'],
	texts: new Map(),
	readded: [],
	message: { subject: 's', body: '' },
	ok: true,
	errors: [],
	merge: false,
	closable: [],
	...over,
});
const review = (over: Partial<MergeReview> = {}): MergeReview => ({
	version: 4,
	messages: [diag('warning')],
	blocks: false,
	edits: [],
	...over,
});

describe('what the button is', () => {
	it('waits while the plan is checked', () => {
		expect(modeOf(null, null)).toEqual({ kind: 'checking' });
	});

	it('is Commit for a plan that schedules, and Commit merge for a merge', () => {
		expect(modeOf(draft(), null)).toEqual({ kind: 'ready', merge: false });
		expect(modeOf(draft({ merge: true }), null)).toEqual({ kind: 'ready', merge: true });
	});

	it('has nothing to commit when no file differs and no merge waits', () => {
		expect(modeOf(draft({ files: [] }), null)).toEqual({ kind: 'nothing' });
		// A merge with no file of its own is still a commit (the merge commit, 18.10).
		expect(modeOf(draft({ files: [], merge: true }), null)).toEqual({ kind: 'ready', merge: true });
	});

	it('is Commit anyway for an ordinary commit with engine errors, naming how many (18.9)', () => {
		expect(modeOf(draft({ ok: false, errors: [diag(), diag()] }), null)).toEqual({
			kind: 'anyway',
			errors: 2,
		});
	});

	it('has no button for a merge that does not schedule (18.9: no override)', () => {
		expect(modeOf(draft({ ok: false, merge: true, errors: [diag()] }), null)).toEqual({
			kind: 'blocked',
			errors: 1,
		});
		// Also when the merge schedules but a new error is in the review (26).
		expect(modeOf(draft({ merge: true }), review({ blocks: true }))).toMatchObject({
			kind: 'blocked',
		});
		// No error to list: the check did not give a result, which the sheet says (0 errors).
		expect(modeOf(draft({ ok: false, merge: true }), null)).toEqual({ kind: 'blocked', errors: 0 });
		expect(modeOf(draft({ ok: false }), null)).toEqual({ kind: 'anyway', errors: 0 });
		// A review with a new error counts its messages.
		expect(modeOf(draft({ merge: true }), review({ blocks: true }))).toEqual({
			kind: 'blocked',
			errors: 1,
		});
	});

	it('is one tap for a merge with warnings neither side had (26)', () => {
		expect(modeOf(draft({ merge: true }), review())).toEqual({ kind: 'review', warnings: 1 });
		// A review does not turn an ordinary commit into a merge.
		expect(modeOf(draft(), review())).toEqual({ kind: 'ready', merge: false });
	});
});

describe('what an answer means for the sheet', () => {
	const anyway: CommitMode = { kind: 'anyway', errors: 2 };
	const ready: CommitMode = { kind: 'ready', merge: false };
	const shown = (mode: CommitMode) => ({ mode, version: 4 });
	const confirm = (over: Partial<Extract<SyncOutcome, { kind: 'confirm' }>> = {}): SyncOutcome => ({
		kind: 'confirm',
		version: 4,
		errors: [diag(), diag()],
		lossy: [],
		...over,
	});

	it('closes for a commit that landed, and says whether anything was sent', () => {
		const synced = (pushed: number): SyncOutcome => ({
			kind: 'synced',
			revision: 'r',
			pulled: false,
			pushed,
		});
		expect(nextOf(synced(1), shown(ready), false)).toEqual({ kind: 'close', result: 'committed' });
		expect(nextOf(synced(0), shown(ready), false)).toEqual({ kind: 'close', result: 'nothing' });
		expect(nextOf({ kind: 'merged', commit: false }, shown(ready), false)).toEqual({
			kind: 'close',
			result: 'merged',
		});
	});

	it('closes for a commit kept in the queue, by why', () => {
		for (const why of ['offline', 'needs-access', 'retrying'] as const) {
			expect(nextOf({ kind: 'queued', writes: 1, why }, shown(ready), false)).toEqual({
				kind: 'close',
				result: `queued-${why}`,
			});
		}
	});

	it('answers a question the button already named at once: the errors are on screen', () => {
		expect(nextOf(confirm(), shown(anyway), false)).toEqual({ kind: 'again' });
	});

	it('asks, naming it, when the button did not name it', () => {
		// Not "Commit anyway" (the plan scheduled when the draft was made).
		expect(nextOf(confirm(), shown(ready), false)).toMatchObject({ kind: 'ask' });
		// A newer version than the one shown.
		expect(nextOf(confirm({ version: 5 }), shown(anyway), false)).toMatchObject({ kind: 'ask' });
		// More errors than were listed.
		expect(
			nextOf(confirm({ errors: [diag(), diag(), diag()] }), shown(anyway), false),
		).toMatchObject({ kind: 'ask' });
		// Files with bytes that are not UTF-8 always ask (18.11).
		expect(nextOf(confirm({ lossy: ['a.tji'] }), shown(anyway), false)).toEqual({
			kind: 'ask',
			errors: [diag(), diag()],
			lossy: ['a.tji'],
		});
		// Already sent with `anyway`: what comes back is asked, not sent again.
		expect(nextOf(confirm(), shown(anyway), true)).toMatchObject({ kind: 'ask' });
	});

	it('takes a new draft when the text changed since the one shown (B1)', () => {
		expect(nextOf({ kind: 'changed', version: 5 }, shown(ready), false)).toEqual({
			kind: 'changed',
		});
	});

	it('hands a block, a review, a conflict and a lost sign-in to the sheet', () => {
		expect(nextOf({ kind: 'blocked', errors: [diag()] }, shown(ready), false)).toMatchObject({
			kind: 'blocked',
		});
		const r = review();
		expect(nextOf({ kind: 'review', review: r }, shown(ready), false)).toEqual({
			kind: 'review',
			review: r,
		});
		expect(nextOf({ kind: 'conflict', conflicts: 1 }, shown(ready), false)).toEqual({
			kind: 'conflict',
		});
		expect(nextOf({ kind: 'needs-access', access: 'signed-out' }, shown(ready), false)).toEqual({
			kind: 'access',
			access: 'signed-out',
		});
	});

	it('words a failure by its error', () => {
		const error = storageError('rate-limited', 'x');
		expect(nextOf({ kind: 'failed', error }, shown(ready), false)).toEqual({
			kind: 'failed',
			error,
		});
	});
});
