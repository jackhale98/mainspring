// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { NOTES } from './resource-tree';
import './status-authors';
import { setup, textsAfter } from './testing';

const PEOPLE = `project p "P" 2026-01-05 +2m
resource team "Team" {
  resource bob "Bob Smith"
  resource ann "Ann"
}
`;
const gone = (tasks: string, resource = 'bob'): string => {
	const { snap, index } = setup(PEOPLE + tasks);
	const r = applyIntent(snap, index, { type: 'deleteResource', resource });
	if (r.status !== 'edit') return r.status === 'refused' ? r.reason : r.status;
	const now = textsAfter(snap, r)['plan.tjp'] ?? '';
	return now.slice(now.search(/^(task|macro) /m));
};

describe('a deleted person’s status notes', () => {
	it.each([
		[
			'its only part: the braces go',
			'task a "A" {\n  journalentry 2026-01-06 "Late" { author bob }\n}\n',
			'task a "A" {\n  journalentry 2026-01-06 "Bob Smith: Late"\n}\n',
		],
		[
			'one line, with other parts',
			'task a "A" { journalentry 2026-01-06 "Late" { alert red author bob flags x } effort 1d }\n',
			'task a "A" { journalentry 2026-01-06 "Bob Smith: Late" { alert red flags x } effort 1d }\n',
		],
		[
			'lines, with details',
			'task a "A" {\n  journalentry 2026-01-06 "Late" {\n    author bob\n    details "Why"\n  }\n}\n',
			'task a "A" {\n  journalentry 2026-01-06 "Bob Smith: Late" {\n    details "Why"\n  }\n}\n',
		],
		[
			'the name there already, and a note of somebody else',
			'task a "A" {\n  journalentry 2026-01-06 "Bob Smith: Late" { author bob }\n  journalentry 2026-01-07 "Ok" { author ann }\n}\n',
			'task a "A" {\n  journalentry 2026-01-06 "Bob Smith: Late"\n  journalentry 2026-01-07 "Ok" { author ann }\n}\n',
		],
	])('%s', (_, before, after) => {
		expect(gone(before)).toBe(after);
	});

	it('of everybody in a deleted group, each by name', () => {
		expect(
			gone(
				'task a "A" {\n  journalentry 2026-01-06 "One" { author bob }\n  journalentry 2026-01-07 "Two" { author ann }\n}\n',
				'team',
			),
		).toBe(
			'task a "A" {\n  journalentry 2026-01-06 "Bob Smith: One"\n  journalentry 2026-01-07 "Ann: Two"\n}\n',
		);
	});

	it('refuses while a note it cannot write names the person, and without the notes’ module', () => {
		expect(
			gone('macro who [author bob]\ntask a "A" { journalentry 2026-01-06 "Late" { ${who} } }\n'),
		).toBe('unfixable-reference');
		const keep = NOTES.release;
		delete NOTES.release;
		expect(gone('task a "A" { journalentry 2026-01-06 "Late" { author bob } }\n')).toBe(
			'unfixable-reference',
		);
		if (keep) NOTES.release = keep;
	});
});
