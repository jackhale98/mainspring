// SPDX-License-Identifier: GPL-2.0-or-later
// addStatusNote, setStatusNote and removeStatusNote (status-notes.ts and status-write.ts; ADR-0029).
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyIntent } from './apply';
import './batch';
import './status-notes';
import { statusNotes } from './status-read';
import { note } from './status-testing';
import { setup, stmt, textsAfter, type Setup } from './testing';
import type { EditIntent, EditResult, StatusNote } from './types';

const HEAD =
	'project x "X" 2026-12-01 +4m {\n  timezone "UTC"\n  extend task { text Issue "Issue" }\n}\nresource bob "Bob B"\n';
const WHEN = '2026-12-24-14:00';
const PLAIN = note(WHEN, 'Waiting for parts');
const FULL = note(WHEN, 'Waiting for parts', {
	author: 'bob',
	alert: 'red',
	details: 'Two lines\n\nof words.',
});

const run = (s: Setup, i: EditIntent): EditResult => applyIntent(s.snap, s.index, i);
const add = (s: Setup, n: StatusNote, task = 'a'): EditResult =>
	run(s, { type: 'addStatusNote', task, note: n });
/** The plan after adding a note to `body`, without the head. */
function added(body: string, n: StatusNote = PLAIN, head = HEAD): string {
	const s = setup(head + body);
	return (textsAfter(s.snap, add(s, n))['plan.tjp'] ?? '').slice(head.length);
}
const target = (s: Setup, needle = 'journalentry') => ({
	task: 'a',
	at: { file: 'plan.tjp', ...stmt(s.file(), needle) },
	basedOn: s.index.version,
});
const set = (s: Setup, n: StatusNote, needle?: string): EditResult =>
	run(s, { type: 'setStatusNote', ...target(s, needle), note: n });
const remove = (s: Setup, needle?: string): EditResult =>
	run(s, { type: 'removeStatusNote', ...target(s, needle) });
const why = (r: EditResult): string => (r.status === 'edit' ? 'edit' : r.reason);
const after = (s: Setup, r: EditResult): string =>
	(textsAfter(s.snap, r)['plan.tjp'] ?? '').slice(HEAD.length);

describe('addStatusNote: what is written', () => {
	it('one line for a short note', () => {
		const at = (n: StatusNote): string => added('task a "A" {\n  duration 5d\n}\n', n);
		const line = (s: string): string =>
			`task a "A" {\n  duration 5d\n  journalentry ${WHEN} "Waiting for parts"${s}\n}\n`;
		expect(at(PLAIN)).toBe(line(''));
		expect(at({ ...FULL, details: null })).toBe(line(' { author bob alert red }'));
		expect(at({ ...PLAIN, alert: 'yellow' })).toBe(line(' { alert yellow }'));
	});

	it('several with details, in the indentation around it', () => {
		const tabs = 'project x "X" 2026-12-01 +4m {\n\ttimezone "UTC"\n}\nresource bob "Bob"\n';
		expect(added('task a "A" {\n\tduration 5d\n}\n', FULL, tabs)).toBe(
			`task a "A" {
	duration 5d
	journalentry ${WHEN} "Waiting for parts" {
		author bob
		alert red
		details -8<-
			<nowiki>Two lines

			of words.</nowiki>
		->8-
	}
}
`,
		);
	});

	it('keeps the line breaks of the file', () => {
		const crlf = (HEAD + 'task a "A" {\n  duration 5d\n}\n').replace(/\n/g, '\r\n');
		const s = setup(crlf);
		const text = textsAfter(s.snap, add(s, FULL))['plan.tjp'] ?? '';
		expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
		const t = setup(text);
		expect(statusNotes(t.snap, t.index, 'a')[0]).toMatchObject({ details: FULL.details });
	});
});

describe('addStatusNote: where', () => {
	const NEW = `journalentry ${WHEN} "Waiting for parts"`;
	it.each([
		['no body', 'task a "A"\n', `task a "A" {\n  ${NEW}\n}\n`],
		['no body, a comment', 'task a "A" # c\n', `task a "A" { # c\n  ${NEW}\n}\n`],
		['no body, a shared line', 'task a "A" task b "B"\n', `task a "A" { ${NEW} } task b "B"\n`],
		['a one-line body', 'task a "A" { priority 5 }\n', `task a "A" { priority 5 ${NEW} }\n`],
		[
			'above the subtasks',
			'task a "A" {\n  priority 5 # p\n\n  # kid\n  task k "K"\n}\n',
			`task a "A" {\n  priority 5 # p\n  ${NEW}\n\n  # kid\n  task k "K"\n}\n`,
		],
		[
			'after an earlier note, with its comment',
			'task a "A" {\n  journalentry 2026-12-02 "x" # t\n  Issue "I"\n  task k "K"\n}\n',
			`task a "A" {\n  journalentry 2026-12-02 "x" # t\n  ${NEW}\n  Issue "I"\n  task k "K"\n}\n`,
		],
		[
			'above a later one and its comment',
			'task a "A" {\n  Issue "I"\n  # later\n  journalentry 2027-01-02 "x"\n}\n',
			`task a "A" {\n  Issue "I"\n  ${NEW}\n  # later\n  journalentry 2027-01-02 "x"\n}\n`,
		],
	])('%s', (_, body, want) => {
		expect(added(body)).toBe(want);
	});

	it('keeps clear of macro calls, and the grammar reads both', () => {
		const head = `${HEAD}macro who [ allocate bob ]\nmacro rest [ { duration 1d } ]\n`;
		const body = 'task a "A" {\n  journalentry 2026-12-02 "x" { }\n  ${who}\n}\n';
		// A call after an entry without braces would be read as a part of it.
		expect(added(body, PLAIN, head)).toBe(
			`task a "A" {\n  journalentry 2026-12-02 "x" { }\n  ${NEW} { }\n  \${who}\n}\n`,
		);
		const s = setup(`${head}task a "A" \${rest}\n`);
		expect(add(s, PLAIN)).toMatchObject({ reason: 'text-only', textOnly: 'macro-call' });
	});
});

describe('addStatusNote: the author', () => {
	const later = 'task a "A"\nresource ann "Ann \\"A\\""\n';
	it('declared later: the headline starts with the name', () => {
		const n = { ...PLAIN, author: 'ann' };
		expect(added(later, n)).toContain(`${WHEN} "Ann \\"A\\": Waiting for parts"\n`);
		const named = { ...n, headline: 'Ann "A": Waiting for parts' };
		expect(added(later, named)).toContain(`${WHEN} "Ann \\"A\\": Waiting for parts"\n`);
	});

	it('unknown: refused', () => {
		expect(why(add(setup(`${HEAD}task a "A"\n`), { ...PLAIN, author: 'eve' }))).toBe(
			'unknown-target',
		);
	});

	it('is written as the file reads it (resourceprefix)', () => {
		const s = setup({
			'plan.tjp': `${HEAD}resource t "T" { resource t.x "X" }\ninclude "a.tji" { resourceprefix t }\n`,
			'a.tji': 'task a "A"\n',
		});
		const r = add(s, { ...PLAIN, author: 'bob' });
		expect(textsAfter(s.snap, r)['a.tji']).toContain('"Bob B: Waiting for parts"');
	});
});

describe('addStatusNote: refusals', () => {
	const s = setup(`${HEAD}task a "A"\n`);
	it.each([
		['before the project', '2026-11-30', 'invalid-value'],
		['its first moment', '2026-12-01', 'edit'],
		['after the project', '2027-05-01', 'invalid-value'],
		['off the resolution', '2026-12-24-14:30', 'invalid-value'],
		['no date', 'soon', 'invalid-value'],
		['a calculated one', '%{2026-12-24 + 1d}', 'invalid-value'],
	])('the date: %s', (_, date, want) => {
		expect(why(add(s, { ...PLAIN, date }))).toBe(want);
	});

	it('no words, a level the plan does not have, no such task', () => {
		expect(why(add(s, { ...PLAIN, headline: ' \n' }))).toBe('invalid-value');
		expect(why(add(s, { ...PLAIN, alert: 'purple' }))).toBe('invalid-value');
		expect(why(add(s, PLAIN, 'zz'))).toBe('unknown-target');
		const own = HEAD.replace(
			'  extend',
			'  alertlevels ok "Fine" "#0F0", bad "Bad" "#F00"\n  extend',
		);
		const t = setup(`${own}task a "A"\n`);
		expect(why(add(t, { ...PLAIN, alert: 'bad' }))).toBe('edit');
		expect(why(add(t, { ...PLAIN, alert: 'red' }))).toBe('invalid-value');
	});

	it('a file read twice, and a task a macro makes', () => {
		const twice = setup({
			'plan.tjp': `${HEAD}task p "P"\ntask q "Q"\ninclude "a.tji" { taskprefix p }\ninclude "a.tji" { taskprefix q }\n`,
			'a.tji': 'task a "A"\n',
		});
		expect(why(add(twice, PLAIN, 'p.a'))).toBe('shared-declaration');
		const macro = setup(`${HEAD}macro t [\n  task a "A"\n]\n\${t}\n`);
		expect(why(add(macro, PLAIN))).toBe('unknown-target');
	});
});

describe('a batch', () => {
	it('adds notes to several tasks, in one undo', () => {
		const s = setup(`${HEAD}task a "A"\ntask b "B"\n`);
		const step = (task: string): EditIntent & { type: 'addStatusNote' } => ({
			type: 'addStatusNote',
			task,
			note: PLAIN,
		});
		const r = run(s, { type: 'batch', intents: [step('a'), step('b')] });
		const text = after(s, r);
		expect(text.match(/journalentry/g)).toHaveLength(2);
		if (r.status !== 'edit') throw new Error(r.reason);
		const cs = r.edit.changes['plan.tjp'];
		const back = cs && r.edit.inverse['plan.tjp']?.apply(cs.apply(s.file().text));
		expect(back?.toString()).toBe(s.file().text.toString());
	});
});

describe('setStatusNote', () => {
	const entry = (s: string): string => `task a "A" {\n  ${s}\n  priority 5\n}\n`;
	const change = (from: string, n: StatusNote): string => {
		const s = setup(HEAD + entry(from));
		return after(s, set(s, n));
	};
	const E = `journalentry ${WHEN}`;

	it('changes what differs and nothing else', () => {
		const from = `${E} 'Old' { alert   yellow /* y */ flags f author bob }`;
		const n = note(WHEN, 'Old', { alert: 'yellow', author: 'bob' });
		const s = setup(HEAD + entry(from));
		expect(why(set(s, n))).toBe('already-set');
		expect(change(from, { ...n, headline: "It's" })).toBe(entry(from.replace('Old', "It\\'s")));
		expect(change(from, { ...n, alert: 'red' })).toBe(entry(from.replace('yellow', 'red')));
		expect(change(from, { ...n, date: '2026-12-25' })).toBe(
			entry(from.replace(WHEN, '2026-12-25')),
		);
	});

	it('keeps a date that names the same time', () => {
		const s = setup(HEAD + entry('journalentry %{2026-12-24 + 14h} "Old"'));
		expect(why(set(s, note(WHEN, 'Old')))).toBe('already-set');
	});

	it('adds and removes the braces', () => {
		const full = `${E} "Waiting for parts" { author bob alert red }`;
		expect(change(`${E} "Waiting for parts"`, { ...FULL, details: null })).toBe(entry(full));
		expect(change(full, PLAIN)).toBe(entry(`${E} "Waiting for parts"`));
		expect(change(full, { ...PLAIN, alert: 'red' })).toBe(
			entry(`${E} "Waiting for parts" { alert red }`),
		);
	});

	it('writes a one-line body on lines when it gets details, with its flags and summary', () => {
		const from = `${E} "Old" { flags f, g alert red summary "In short" }`;
		const lines = `${E} "Old" {
    author bob
    flags f, g
    alert red
    summary "In short"
    details -8<-
      <nowiki>Two lines

      of words.</nowiki>
    ->8-
  }`;
		expect(change(from, { ...FULL, headline: 'Old' })).toBe(entry(lines));
	});

	it('edits a body on several lines in its place, and keeps its comments', () => {
		const from = `${E} "Old" {
    # who
    author bob
    flags f # why
    summary "S"
    details -8<-
      <nowiki>One</nowiki>
    ->8-
  }`;
		const n = note(WHEN, 'Old', { author: 'bob', details: 'One' });
		const at = (more: Partial<StatusNote>): string => change(from, { ...n, ...more });
		expect(at({ details: 'Two\n\tmore' })).toBe(
			entry(from.replace('<nowiki>One', '<nowiki>Two\n      </nowiki><nowiki>\tmore')),
		);
		expect(at({ alert: 'red' })).toBe(entry(from.replace('bob\n', 'bob\n    alert red\n')));
		expect(at({ author: null })).toBe(entry(from.replace('    author bob\n', '')));
		expect(at({ author: null, alert: 'red' })).toBe(
			entry(from.replace('    # who\n    author bob\n', '    alert red\n    # who\n')),
		);
		expect(at({ details: null })).toBe(entry(from.replace(/ {4}details[^]*->8-\n/, '')));
	});

	it('details with markup can stay or go, not change', () => {
		const from = `${E} "Old" { details "see [http://x y]" }`;
		const n = note(WHEN, 'New', { details: 'see [http://x y]' });
		expect(change(from, n)).toBe(entry(from.replace('Old', 'New')));
		expect(change(from, note(WHEN, 'Old'))).toBe(entry(`${E} "Old"`));
		const s = setup(HEAD + entry(from));
		expect(why(set(s, { ...n, details: 'other' }))).toBe('unsupported-form');
	});

	it('refuses the values addStatusNote refuses', () => {
		const s = setup(HEAD + entry(`${E} "Old"`));
		expect(why(set(s, note('2026-11-01', 'Old')))).toBe('invalid-value');
		expect(why(set(s, note(WHEN, 'Old', { alert: 'purple' })))).toBe('invalid-value');
		expect(why(set(s, note(WHEN, ' ')))).toBe('invalid-value');
	});
});

describe('removeStatusNote', () => {
	it.each([
		'task a "A"\ntask b "B"\n',
		'task a "A" # c\n',
		'task a "A" /* c */ # d\n',
		'task a "A" task b "B"\n',
		'task a "A" { priority 5 }\n',
		'task a "A" {\n  priority 5 # p\n\n  # kid\n  task k "K"\n}\n',
		'task a "A" {\n  # only a comment\n}\n',
		'task a "A"',
	])('undoes addStatusNote byte for byte: %j', (body) => {
		for (const n of [PLAIN, FULL]) {
			for (const eol of ['\n', '\r\n']) {
				const text = (HEAD + body).replace(/\n/g, eol);
				const s = setup(text);
				const t = setup(textsAfter(s.snap, add(s, n))['plan.tjp'] ?? '');
				expect(textsAfter(t.snap, remove(t))['plan.tjp']).toBe(text);
			}
		}
	});

	it('leaves a comment above it, and then the braces', () => {
		const s = setup(`${HEAD}task a "A" {\n  # why\n  journalentry ${WHEN} "x"\n}\n`);
		expect(after(s, remove(s))).toBe('task a "A" {\n  # why\n}\n');
	});

	it('leaves the braces before a macro call, which would join the header', () => {
		const head = `${HEAD}macro rest [ { duration 1d } ]\n`;
		for (const body of [`{ journalentry ${WHEN} "x" }`, `{\n  journalentry ${WHEN} "x"\n}`]) {
			const s = setup(`${head}task a "A" ${body}\n\${rest}\n`);
			const text = textsAfter(s.snap, remove(s))['plan.tjp'] ?? '';
			expect(text.slice(head.length)).toMatch(/^task a "A" \{\s*\}\n\$\{rest\}\n$/);
		}
	});

	it('takes one of several, also in a supplement', () => {
		const body = `task a "A"\nsupplement task a {\n  journalentry 2026-12-02 "x"\n  journalentry ${WHEN} "y"\n}\n`;
		const s = setup(HEAD + body);
		expect(after(s, remove(s, 'journalentry 2026-12-02'))).toBe(
			body.replace('  journalentry 2026-12-02 "x"\n', ''),
		);
		const one = setup(`${HEAD}task a "A"\nsupplement task a {\n  journalentry ${WHEN} "y"\n}\n`);
		expect(after(one, remove(one))).toBe('task a "A"\nsupplement task a {\n}\n');
	});
});

describe('the entry named', () => {
	const s = setup(`${HEAD}task a "A" { journalentry ${WHEN} "x" }\ntask b "B"\n`);
	it('must be read in this version, and be a note of the task', () => {
		const t = target(s);
		const old = { ...t, basedOn: t.basedOn - 1 };
		expect(why(run(s, { type: 'removeStatusNote', ...old }))).toBe('target-changed');
		expect(why(run(s, { type: 'setStatusNote', ...old, note: PLAIN }))).toBe('target-changed');
		expect(why(run(s, { type: 'removeStatusNote', ...t, task: 'b' }))).toBe('target-changed');
		const at = { ...t.at, to: t.at.to - 1 };
		expect(why(run(s, { type: 'removeStatusNote', ...t, at }))).toBe('target-changed');
	});

	it('with a macro in it is text only, another form is not supported', () => {
		for (const e of ['"${x}"', '"x" { author ${x} }']) {
			const m = setup(`${HEAD}macro x [bob]\ntask a "A" { journalentry ${WHEN} ${e} }\n`);
			expect(why(set(m, PLAIN))).toBe('text-only');
			expect(why(remove(m))).toBe('text-only');
		}
		const odd = setup(`${HEAD}task a "A" { journalentry ${WHEN} "x" { alert red green } }\n`);
		expect(why(set(odd, PLAIN))).toBe('unsupported-form');
		const wrong = setup(`${HEAD}task a "A" { journalentry ${WHEN} "x" { depends b } }\n`);
		expect(why(set(wrong, PLAIN))).toBe('syntax-error');
	});
});

it("dates are read in the plan's time zone, with its resolution", () => {
	const files = {
		'plan.tjp':
			'project x "X" 2026-12-01 - 2026-12-31 {\n  timezone "America/New_York"\n  timingresolution 30min\n}\ntask a "A"\n',
	};
	const snap = createWorkspace({ entry: 'plan.tjp', files }).snapshot();
	const index = buildIndex(snap, undefined, { cache: null, zones: createTimeZoneHost() });
	const at = (date: string): string =>
		why(applyIntent(snap, index, { type: 'addStatusNote', task: 'a', note: note(date, 'x') }));
	expect(at('2026-12-24-14:30')).toBe('edit');
	// The project's own dates are read before `timezone`, in UTC (checked with native tj3).
	expect(at('2026-12-31')).toBe('invalid-value');
	expect(at('2026-12-30-19:30')).toBe('invalid-value');
	expect(at('2026-12-30-19:00')).toBe('edit');
	expect(at('2026-12-31-00:00-+0000')).toBe('edit');
});
