// SPDX-License-Identifier: GPL-2.0-or-later
// "Needs review" counting (phase-4.md 26; check.ts): keys by level and id, the allowance of the two
// sides, a later count against it, and the diagnostics a key names.
import { describe, expect, it } from 'vitest';
import type { EngineMessage } from '../../engine/protocol';
import type { TjpDiagnostic } from '../tjp/diagnostics-types';
import { countsOf, isErrorKey, messagesOf, overOf, stillOver } from './check';

const m = (level: EngineMessage['level'], id: string): EngineMessage => ({
	level,
	id,
	text: id,
	file: null,
	line: null,
	column: null,
	scenario: null,
});
const counts = (...ms: EngineMessage[]) => countsOf({ messages: ms });

describe('countsOf', () => {
	it('counts fatal, error and warning by level and id; never info or debug', () => {
		expect([
			...counts(
				m('warning', 'w'),
				m('warning', 'w'),
				m('error', 'e'),
				m('fatal', 'e'),
				m('info', 'i'),
				m('debug', 'd'),
			),
		]).toEqual([
			['warning:w', 2],
			['error:e', 1],
			['fatal:e', 1],
		]);
		expect(isErrorKey('fatal:x')).toBe(true);
		expect(isErrorKey('error:x')).toBe(true);
		expect(isErrorKey('warning:x')).toBe(false);
	});
});

describe('overOf (26)', () => {
	const W = 'warning:priority_inversion';
	const E = 'error:task_overspecified';

	it('is what the merged text has beyond max(0, ours + theirs - base)', () => {
		const merged = new Map([
			[W, 1],
			[E, 1],
		]);
		const none = new Map<string, number>();
		expect([...overOf(merged, none, none, none)]).toEqual([
			[W, 0],
			[E, 0],
		]);
		// Each side alone had the warning, the base did not: both edits bring two.
		expect([...overOf(new Map([[W, 2]]), new Map([[W, 1]]), new Map([[W, 1]]), none)]).toEqual([]);
		// The base had one, theirs removed it, ours kept it: the merge allows none (the floor's 0).
		expect([...overOf(new Map([[W, 1]]), new Map([[W, 1]]), none, new Map([[W, 1]]))]).toEqual([
			[W, 0],
		]);
		// The review's case (M3): base 1, ours fixed it (0), theirs left it (1), the merge has one:
		// allowed 0 + 1 - 1 = 0, so it is new (a max with theirs alone would have allowed it).
		expect([...overOf(new Map([[W, 1]]), none, new Map([[W, 1]]), new Map([[W, 1]]))]).toEqual([
			[W, 0],
		]);
		// Both sides kept the base's one: one is allowed.
		expect([
			...overOf(new Map([[W, 1]]), new Map([[W, 1]]), new Map([[W, 1]]), new Map([[W, 1]])),
		]).toEqual([]);
	});

	it('counts against ours alone when the other sides could not be scheduled', () => {
		expect([...overOf(new Map([[W, 1]]), new Map(), null, null)]).toEqual([[W, 0]]);
		expect([...overOf(new Map([[W, 1]]), new Map([[W, 1]]), null, null)]).toEqual([]);
	});
});

describe('stillOver and messagesOf', () => {
	it('counts a later text again against the allowance', () => {
		const over = new Map([
			['warning:w', 0],
			['error:e', 1],
		]);
		expect(stillOver(over, new Map([['error:e', 2]]))).toEqual(['error:e']);
		expect(stillOver(over, new Map([['error:e', 1]]))).toEqual([]);
	});

	it('picks the engine diagnostics a key names', () => {
		const d = (severity: TjpDiagnostic['severity'], messageId: string, source = 'engine') =>
			({ severity, messageId, source }) as TjpDiagnostic;
		const all = [d('error', 'e'), d('warning', 'w'), d('warning', 'x'), d('error', 'e', 'syntax')];
		expect(messagesOf(all, ['fatal:e', 'warning:w'])).toEqual([all[0], all[1]]);
	});
});
