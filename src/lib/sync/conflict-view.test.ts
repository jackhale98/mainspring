// SPDX-License-Identifier: GPL-2.0-or-later
// What the conflict view shows and what its choices come to (conflict-view.ts; phase-4.md 8.3, 6.4
// rule 3; T16), against the real merge and `resolve`: whatever a pick is, the text that comes out is
// what `resolve` makes of exactly that choice, and no pick leaves the other side's text out unless
// the person chose so. Over 400 lines because the corpus of conflicts (built by the real merge) is
// shared by the groups, the picks, Edit… and the words.
import { describe, expect, it } from 'vitest';
import { merge1, mergeAll } from '../tjp/merge/testing';
import { isUnresolved, type MergeConflict, type WorkspaceMerge } from '../tjp/merge/types';
import { resolve } from './merge';
import {
	EMPTY_DRAFTS,
	allowed,
	commentDropped,
	doneSentence,
	editOf,
	effectOf,
	groupsOf,
	headerOf,
	linesOf,
	nextOf,
	regionText,
	remainingOf,
	resolutionsOf,
	seedSide,
	shapeOf,
	staleEdit,
	startOf,
	takeOf,
	withEdit,
	withPick,
	withStored,
	type Drafts,
	type Pick,
} from './conflict-view';

const BASE = [
	'project p "P" 2027-01-04 +1m',
	'resource dev "Dev"',
	'task a "A" {',
	'  effort 3d',
	'  allocate dev',
	'}',
	'task b "B" {',
	'  effort 2d',
	'}',
	'',
].join('\n');
const swap = (t: string, from: string, to: string): string => {
	if (!t.includes(from)) throw new Error(`no "${from}"`);
	return t.replace(from, to);
};

/** Two attributes of A, one of B (three conflicts, two groups). */
function attributes(): WorkspaceMerge {
	const ours = swap(swap(BASE, 'effort 3d', 'effort 5d\n  priority 100'), 'effort 2d', 'effort 1d');
	const theirs = swap(
		swap(BASE, 'effort 3d', 'effort 8d\n  priority 900'),
		'effort 2d',
		'effort 4d',
	);
	return merge1(BASE, ours, theirs);
}
/** B deleted there and changed here (a block). */
const deletedTheirs = (): WorkspaceMerge =>
	merge1(
		BASE,
		swap(BASE, 'effort 2d', 'effort 9d'),
		swap(BASE, /task b[^]*\n}\n/.exec(BASE)![0], ''),
	);
/** Both sides added a task at the end (different ids: Keep both). */
const addedTwice = (): WorkspaceMerge =>
	merge1(BASE, `${BASE}task c "C" {\n  effort 1d\n}\n`, `${BASE}task d "D" {\n  effort 2d\n}\n`);
/** The same line of the header changed on both sides (a text conflict). */
const textual = (): WorkspaceMerge =>
	merge1(`# plan\n${BASE}`, `# ours\n${BASE}`, `# theirs\n${BASE}`);
const fileLevel = (): WorkspaceMerge =>
	mergeAll(
		'plan.tjp',
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n', 'a.tji': 'x\n' },
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n', 'a.tji': 'y\n' },
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n' },
	);

const fileMine = (): WorkspaceMerge =>
	mergeAll(
		'plan.tjp',
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n', 'a.tji': 'x\n' },
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n' },
		{ 'plan.tjp': 'project p "P" 2027-01-04 +1m\n', 'a.tji': 'y\n' },
	);

const corpus: Array<[string, () => WorkspaceMerge]> = [
	['attributes', attributes],
	['a block deleted there, changed here', deletedTheirs],
	['two tasks added at one place', addedTwice],
	['text outside any block', textual],
	['a file deleted there, changed here', fileLevel],
	['a file deleted here, changed there', fileMine],
];

const picked = (m: WorkspaceMerge, p: Pick): Drafts =>
	m.conflicts.reduce(
		(d, c) => withPick(d, c, allowed(c).includes(p) ? p : (allowed(c)[0] as Pick)),
		EMPTY_DRAFTS,
	);

describe('the conflicts the corpus makes', () => {
	it('has every kind the view shows', () => {
		const kinds = new Set(
			corpus.flatMap(([, f]) =>
				f().conflicts.map((c) =>
					c.subject.kind === 'block' || c.subject.kind === 'file'
						? `${c.subject.kind}:${c.subject.change}`
						: c.subject.kind,
				),
			),
		);
		expect([...kinds].sort()).toEqual([
			'attribute',
			'block:added-twice',
			'block:deleted-theirs',
			'file:deleted-ours',
			'file:deleted-theirs',
			'text',
		]);
	});
});

describe('groups', () => {
	it('puts a task’s attributes in one group and a resource’s or another task’s in their own', () => {
		const g = groupsOf(attributes().conflicts);
		expect(g.map((x) => [x.kind, x.kindLabel, x.title, x.items.map((i) => i.label)])).toEqual([
			['attributes', 'Task', 'A', ['effort', 'priority']],
			['attributes', 'Task', 'B', ['effort']],
		]);
	});

	it('keeps text, block and file conflicts apart, each with a sentence of its own', () => {
		const g = groupsOf([
			...deletedTheirs().conflicts,
			...textual().conflicts,
			...fileLevel().conflicts,
		]);
		expect(g.map((x) => [x.kind, x.title, x.items.length])).toEqual([
			['block', 'B', 1],
			['text', 'plan.tjp', 1],
			['file', 'a.tji', 1],
		]);
		expect(g[0]?.note).toBe('The other side deleted this, and you changed it.');
		expect(g[2]?.note).toBe('The other side deleted this file, and you changed it.');
	});

	it('says "both added something here" for tasks added at one place', () => {
		const c = addedTwice().conflicts;
		expect(c).toHaveLength(1);
		expect(groupsOf(c)[0]?.note).toBe('Both sides added something here.');
	});
});

describe('the choices a conflict offers', () => {
	it('offers Keep both exactly where the merge says it is meaningful', () => {
		for (const [, f] of corpus) {
			for (const c of f().conflicts) {
				expect(allowed(c).includes('both')).toBe(c.both && c.only === null);
				expect(allowed(c).at(-1)).toBe('edit');
			}
		}
		expect(addedTwice().conflicts.every((c) => allowed(c).includes('both'))).toBe(true);
		expect(attributes().conflicts.some((c) => allowed(c).includes('both'))).toBe(false);
	});

	it('offers only the moving side where the merge names one', () => {
		const c = { ...attributes().conflicts[0]!, only: 'ours' as const };
		expect(allowed(c)).toEqual(['ours', 'edit']);
		expect(takeOf(withPick(EMPTY_DRAFTS, c, 'theirs'), c)).toBeNull();
		const t = { ...c, only: 'theirs' as const };
		expect(allowed(t)).toEqual(['theirs', 'edit']);
	});

	it('does not take a pick the conflict does not offer', () => {
		const c = attributes().conflicts[0]!;
		const d = withPick(EMPTY_DRAFTS, c, 'both');
		expect(d.picks.has(c.id)).toBe(false);
		expect(takeOf(d, c)).toBeNull();
	});

	it('counts what still needs a choice, and hands over only what has one', () => {
		const m = attributes();
		const [a, b, c] = m.conflicts as [MergeConflict, MergeConflict, MergeConflict];
		let d = withPick(EMPTY_DRAFTS, a, 'ours');
		expect(remainingOf(m.conflicts, d).map((x) => x.id)).toEqual([b.id, c.id]);
		expect(resolutionsOf(m.conflicts, d)).toEqual([{ conflict: a.id, take: 'ours' }]);
		d = withPick(withPick(d, b, 'theirs'), c, 'ours');
		expect(remainingOf(m.conflicts, d)).toEqual([]);
		expect(resolutionsOf(m.conflicts, d).map((r) => r.take)).toEqual(['ours', 'theirs', 'ours']);
	});

	it('ignores a choice for a conflict that is gone', () => {
		const m = attributes();
		const d = withPick(EMPTY_DRAFTS, m.conflicts[0]!, 'ours');
		expect(resolutionsOf([m.conflicts[1]!], d)).toEqual([]);
	});
});

describe('every pick comes out of resolve as exactly that choice', () => {
	for (const [name, make] of corpus) {
		for (const p of ['ours', 'theirs', 'both'] as const) {
			it(`${name}: ${p}`, () => {
				const m = make();
				const out = resolve(m, resolutionsOf(m.conflicts, picked(m, p)));
				const want = resolve(
					m,
					m.conflicts.map((c) => ({
						conflict: c.id,
						take: allowed(c).includes(p) ? p : (allowed(c)[0] as 'ours' | 'theirs'),
					})),
				);
				expect(isUnresolved(out)).toBe(false);
				expect(out).toEqual(want);
			});
		}
	}

	it('Keep mine and Take theirs each leave the other side’s statement out, as said', () => {
		const m = attributes();
		const c = m.conflicts[0]!;
		const mine = resolve(m, resolutionsOf([c], withPick(EMPTY_DRAFTS, c, 'ours')));
		const theirs = resolve(m, resolutionsOf([c], withPick(EMPTY_DRAFTS, c, 'theirs')));
		// Only the first conflict is chosen: the others stay unresolved, never guessed.
		expect(isUnresolved(mine)).toBe(true);
		expect(isUnresolved(theirs)).toBe(true);
		const all = (take: 'ours' | 'theirs') =>
			resolve(
				m,
				m.conflicts.map((x) => ({ conflict: x.id, take })),
			) as Map<string, string>;
		expect(all('ours').get('plan.tjp')).toContain('effort 5d');
		expect(all('ours').get('plan.tjp')).not.toContain('effort 8d');
		expect(all('theirs').get('plan.tjp')).toContain('effort 8d');
		expect(all('theirs').get('plan.tjp')).not.toContain('effort 5d');
	});

	it('Keep both keeps every line of both sides, ours first', () => {
		const m = addedTwice();
		const out = resolve(m, resolutionsOf(m.conflicts, picked(m, 'both'))) as Map<string, string>;
		const text = out.get('plan.tjp')!;
		expect(text.indexOf('task c "C"')).toBeGreaterThan(0);
		expect(text.indexOf('task d "D"')).toBeGreaterThan(text.indexOf('task c "C"'));
		expect(text).toContain('effort 1d');
		expect(text).toContain('effort 2d');
	});
});

describe('Edit…', () => {
	const make = (c: MergeConflict, text: string): Drafts => withEdit(EMPTY_DRAFTS, c, text);
	const one = (m: WorkspaceMerge, c: MergeConflict, typed: string): string => {
		const r = resolve(
			m,
			resolutionsOf(m.conflicts.length === 1 ? m.conflicts : [c], make(c, typed)),
		);
		expect(isUnresolved(r)).toBe(false);
		return (r as Map<string, string>).get(c.file)!;
	};

	it('starts from ours, and from the other sides on request', () => {
		const c = addedTwice().conflicts[0]!;
		expect(editOf(EMPTY_DRAFTS, c)).toBe('task c "C" {\n  effort 1d\n}\n');
		expect(startOf(c, 'theirs')).toBe('task d "D" {\n  effort 2d\n}\n');
		expect(startOf(c, 'both')).toBe('task c "C" {\n  effort 1d\n}\ntask d "D" {\n  effort 2d\n}\n');
		const d = withPick(EMPTY_DRAFTS, c, 'edit');
		expect(takeOf(d, c)).toEqual({ text: 'task c "C" {\n  effort 1d\n}\n' });
	});

	it('puts the typed text where the region was, exactly (an attribute)', () => {
		const m = merge1(
			BASE,
			swap(BASE, 'effort 3d', 'effort 5d'),
			swap(BASE, 'effort 3d', 'effort 8d'),
		);
		const c = m.conflicts[0]!;
		expect(one(m, c, 'effort 6d')).toBe(swap(BASE, 'effort 3d', 'effort 6d'));
		// The field's own trailing line end and indentation are not part of a statement.
		expect(one(m, c, '  effort 6d\n')).toBe(swap(BASE, 'effort 3d', 'effort 6d'));
		// Nothing typed removes the statement and its line.
		expect(one(m, c, '')).toBe(swap(BASE, '  effort 3d\n', ''));
	});

	it('keeps a block typed without its last line end from running into the next line', () => {
		const m = addedTwice();
		const c = m.conflicts[0]!;
		expect(regionText(c, 'task e "E" {\n}')).toBe('task e "E" {\n}\n');
		expect(one(m, c, 'task e "E" {\n}')).toBe(`${BASE}task e "E" {\n}\n`);
		expect(one(m, c, '')).toBe(BASE);
	});

	it('writes the region’s own line ends (CRLF stays CRLF)', () => {
		const base = 'a\r\nb\r\nc\r\n';
		const m = merge1(base, 'a\r\nB1\r\nc\r\n', 'a\r\nB2\r\nc\r\n');
		const c = m.conflicts[0]!;
		expect(regionText(c, 'x\ny')).toBe('x\r\ny\r\n');
		expect(one(m, c, 'x\ny')).toBe('a\r\nx\r\ny\r\nc\r\n');
		// What the field shows has no `\r`.
		expect(startOf(c, 'ours')).toBe('B1\n');
	});

	it('does not add a line end to a whole file', () => {
		const c = fileLevel().conflicts[0]!;
		expect(regionText(c, 'z')).toBe('z');
	});

	it('is the pick for a conflict as soon as it is typed, and survives another pick', () => {
		const c = attributes().conflicts[0]!;
		let d = withEdit(EMPTY_DRAFTS, c, 'effort 6d');
		expect(d.picks.get(c.id)).toBe('edit');
		d = withPick(d, c, 'ours');
		expect(takeOf(d, c)).toBe('ours');
		d = withPick(d, c, 'edit');
		expect(takeOf(d, c)).toEqual({ text: 'effort 6d' });
	});
});

describe('an attribute’s place in the file (T16 review L4, N3)', () => {
	const one = (body: string, eol = '\n'): WorkspaceMerge => {
		const t = (e: string): string =>
			`project p "P" 2027-01-04 +1m${eol}task a "A" ${body.replace('E', e)}${eol}`;
		return merge1(t('3d'), t('5d'), t('8d'));
	};
	const typed = (m: WorkspaceMerge, text: string): string => {
		const c = m.conflicts[0]!;
		const shape = shapeOf(m.files, c);
		const r = resolve(
			m,
			resolutionsOf(m.conflicts, withEdit(EMPTY_DRAFTS, c, text), new Map([[c.id, shape]])),
		);
		return (r as Map<string, string>).get('plan.tjp')!;
	};

	it('a comment typed into a statement that shares its line would hide the rest, so it is left out', () => {
		const m = one('{ effort E }');
		const c = m.conflicts[0]!;
		expect(shapeOf(m.files, c)).toMatchObject({ inline: true });
		expect(commentDropped('effort 6d # why', shapeOf(m.files, c))).toBe(true);
		expect(commentDropped('effort 6d // why', shapeOf(m.files, c))).toBe(true);
		expect(commentDropped('note "a # b"', shapeOf(m.files, c))).toBe(false);
		expect(typed(m, 'effort 6d # why')).toContain('{ effort 6d }');
		expect(typed(m, 'effort 6d // why')).toContain('{ effort 6d }');
		// A '#' inside a quoted string is not a comment.
		expect(typed(m, 'note "a # b"')).toContain('{ note "a # b" }');
	});

	it('reads a string over several lines as one string, quoted or between -8<- and ->8- (re-check L-b)', () => {
		const m = one('{ effort E }');
		const shape = shapeOf(m.files, m.conflicts[0]!);
		// A quoted string that spans lines: its "//" is text, and the closing brace stays outside it.
		expect(commentDropped('note "multi\nline http://x"', shape)).toBe(false);
		expect(typed(m, 'note "multi\nline http://x"')).toContain('note "multi\nline http://x" }');
		// TaskJuggler's scissors string keeps everything between its marks.
		expect(commentDropped('note -8<-\nhttp://x # y\n->8-', shape)).toBe(false);
		expect(typed(m, 'note -8<-\nhttp://x # y\n->8-')).toContain('http://x # y\n->8- }');
		// A comment after the string is still left out.
		expect(typed(m, 'note "a" # why')).toContain('{ note "a" }');
	});

	it('keeps a comment where the statement has its line to itself', () => {
		const m = one('{\n  effort E\n}');
		const c = m.conflicts[0]!;
		expect(shapeOf(m.files, c)).toMatchObject({ inline: false });
		expect(commentDropped('effort 6d # why', shapeOf(m.files, c))).toBe(false);
		expect(typed(m, 'effort 6d # why')).toContain('  effort 6d # why\n');
	});

	it('writes the file’s line ends for a statement of several lines (CRLF)', () => {
		const m = one('{\r\n  effort E\r\n}', '\r\n');
		const c = m.conflicts[0]!;
		expect(shapeOf(m.files, c).crlf).toBe(true);
		expect(typed(m, 'effort 6d\n  priority 3')).toContain('  effort 6d\r\n  priority 3\r\n}');
	});
});

describe('Edit… where you deleted it, and where your text moved on (T16 review N4, N5)', () => {
	it('starts from theirs when yours is not there', () => {
		const gone = merge1(
			BASE,
			swap(BASE, /task b[^]*\n}\n/.exec(BASE)![0], ''),
			swap(BASE, 'effort 2d', 'effort 9d'),
		).conflicts[0]!;
		expect(gone.ours).toBeNull();
		expect(seedSide(gone)).toBe('theirs');
		expect(editOf(EMPTY_DRAFTS, gone)).toBe(startOf(gone, 'theirs'));
		expect(takeOf(withPick(EMPTY_DRAFTS, gone, 'edit'), gone)).toEqual({ text: gone.theirs });
		expect(seedSide(deletedTheirs().conflicts[0]!)).toBe('ours');
	});

	it('knows when your text changed after the Edit… was begun', () => {
		const c = attributes().conflicts[0]!;
		const d = withPick(EMPTY_DRAFTS, c, 'edit');
		expect(staleEdit(d, c)).toBe(false);
		expect(staleEdit(d, { ...c, ours: 'effort 7d' })).toBe(true);
		// Only an Edit… can be stale.
		expect(staleEdit(withPick(d, c, 'ours'), { ...c, ours: 'effort 7d' })).toBe(false);
	});
});

describe('stored choices', () => {
	it('come back as picks, and an edited text as the field’s text', () => {
		const m = attributes();
		const [a, b] = m.conflicts as [MergeConflict, MergeConflict];
		const d = withStored(EMPTY_DRAFTS, [
			{ conflict: a.id, take: 'theirs' },
			{ conflict: b.id, take: { text: 'priority 500' } },
		]);
		expect(d.picks.get(a.id)).toBe('theirs');
		expect(d.picks.get(b.id)).toBe('edit');
		expect(editOf(d, b)).toBe('priority 500');
		expect(takeOf(d, b)).toEqual({ text: 'priority 500' });
	});

	it('do not replace what is picked now', () => {
		const a = attributes().conflicts[0]!;
		const d = withStored(withPick(EMPTY_DRAFTS, a, 'ours'), [{ conflict: a.id, take: 'theirs' }]);
		expect(d.picks.get(a.id)).toBe('ours');
	});
});

describe('words', () => {
	it('says what each pick leaves out', () => {
		const c = attributes().conflicts[0]!;
		expect(effectOf(c, null, 'github')).toBe('Nothing chosen yet.');
		expect(effectOf(c, 'ours', 'github')).toBe('Your version stays. GitHub’s is left out.');
		expect(effectOf(c, 'theirs', 'github')).toBe(
			'GitHub’s version replaces yours. Yours is left out.',
		);
		expect(effectOf(c, 'theirs', 'folder')).toBe(
			'The folder’s version replaces yours. Yours is left out.',
		);
		expect(effectOf(c, 'both', 'github')).toBe('Yours comes first, then GitHub’s. Both are kept.');
		expect(effectOf(c, 'edit', 'github')).toBe('Your own text replaces both.');
	});

	it('says removal where a side has nothing', () => {
		const c = deletedTheirs().conflicts[0]!;
		expect(c.theirs).toBeNull();
		expect(effectOf(c, 'theirs', 'github')).toBe(
			'It is removed, as GitHub did. Yours is left out.',
		);
	});

	it('writes the header with the commit, its author and how long ago, or says "on disk"', () => {
		const t = { revision: '3f2a91bd0c7e4455aa', author: 'octocat' };
		expect(headerOf('github', 2, t, '10 min. ago')).toBe(
			'2 conflicts with GitHub: commit 3f2a91b by octocat, 10 min. ago',
		);
		expect(headerOf('github', 1, { ...t, author: null }, null)).toBe(
			'1 conflict with GitHub: commit 3f2a91b by its author',
		);
		expect(headerOf('folder', 3, t, '2 hr. ago')).toBe(
			'3 conflicts with the folder: changed on disk, 2 hr. ago',
		);
	});

	it('splits a side into the lines it shows', () => {
		expect(linesOf(null)).toEqual([]);
		expect(linesOf('a\r\nb\r\n')).toEqual(['a', 'b']);
		expect(linesOf('a\n\nb')).toEqual(['a', '', 'b']);
		expect(linesOf('')).toEqual([]);
	});
});

describe('the result in words', () => {
	it('never says a merge schedules when it did not (a folder: Save stays)', () => {
		expect(doneSentence({ kind: 'ok', commit: true }, 'folder')).toMatch(/schedules/);
		const e = [{} as never];
		const bad = doneSentence({ kind: 'ok', commit: true, errors: e }, 'folder');
		expect(bad).not.toMatch(/The plan schedules/);
		expect(bad).toMatch(/1 error/);
		expect(doneSentence({ kind: 'ok', commit: true, errors: [] }, 'folder')).toMatch(
			/did not finish/,
		);
		expect(nextOf({ kind: 'merged', commit: true, errors: e })).toEqual({
			kind: 'done',
			done: { kind: 'ok', commit: true, errors: e },
		});
	});
});

describe('what Apply came to', () => {
	it('maps each outcome to the next step', () => {
		expect(nextOf({ kind: 'merged', commit: true })).toEqual({
			kind: 'done',
			done: { kind: 'ok', commit: true },
		});
		expect(nextOf({ kind: 'blocked', errors: [] })).toEqual({
			kind: 'done',
			done: { kind: 'blocked', errors: [] },
		});
		expect(nextOf({ kind: 'conflict', conflicts: 2 })).toEqual({ kind: 'again', conflicts: 2 });
		expect(nextOf({ kind: 'cancelled' })).toEqual({ kind: 'close' });
		expect(nextOf({ kind: 'failed', error: { kind: 'offline', message: 'x' } as never })).toEqual({
			kind: 'note',
			note: 'offline',
		});
		expect(nextOf({ kind: 'failed', error: { kind: 'server', message: 'x' } as never })).toEqual({
			kind: 'note',
			note: 'failed',
		});
		expect(nextOf({ kind: 'browser-only' })).toEqual({ kind: 'note', note: 'failed' });
	});
});
