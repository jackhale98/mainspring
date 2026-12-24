// SPDX-License-Identifier: GPL-2.0-or-later
// `moveTask` keeps declarations above what names them (ADR-0029, "Done when" 9 of release 10): TaskJuggler
// looks up a note's author, and the task of a person's booking, while it reads them.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { setup, textsAfter } from './testing';
import type { EditIntent } from './types';

const HEAD =
	'project p "P" 2026-01-05 +2m { now 2026-01-10 trackingscenario plan }\nresource ann "Ann"\n';
const WORK = 'supplement resource ann { booking a 2026-01-05-09:00 +8h { overtime 2 } }\n';
const move = (text: string, over: Partial<Extract<EditIntent, { type: 'moveTask' }>>): string => {
	const { snap, index } = setup(HEAD + text);
	const r = applyIntent(snap, index, {
		type: 'moveTask',
		task: 'b',
		parent: null,
		index: 0,
		...over,
	});
	return r.status === 'edit'
		? (textsAfter(snap, r)['plan.tjp'] ?? '').slice(HEAD.length)
		: r.status === 'refused'
			? r.reason
			: r.status;
};

describe('moveTask and the reading order', () => {
	const NOTE = 'task b "B" { journalentry 2026-01-06 "x" { author bob } }\n';
	const A = 'task a "A" { effort 5d allocate ann }\n';

	it('does not go above the person a note names, and goes up to it', () => {
		const text = `${A}resource bob "Bob"\n${NOTE}`;
		expect(move(text, {})).toBe('unfixable-reference');
		expect(move(`resource bob "Bob"\n${A}${NOTE}`, {})).toBe(`resource bob "Bob"\n${NOTE}${A}`);
	});

	it('does not go below the work recorded on it, alone or into a group', () => {
		const text = `${A}${WORK}task b "B" { }\n`;
		expect(move(text, { task: 'a', index: 1 })).toBe('unfixable-reference');
		expect(move(text, { task: 'a', parent: 'b' })).toBe('unfixable-reference');
		expect(move(`${A}task b "B" { }\n${WORK}`, { task: 'a', index: 1 })).toBe(
			`task b "B" { }\n${A}${WORK}`,
		);
	});
});
