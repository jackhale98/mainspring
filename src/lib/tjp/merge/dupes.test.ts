// SPDX-License-Identifier: GPL-2.0-or-later
// No silent duplicates (phase-4.md 6.4 rule 3): the same id added, or moved, to different places
// on the two sides; each choice keeps its side's copy where it was (review round 5).
import { describe, expect, it } from 'vitest';
import { bothAdded } from './dupes';
import { lined } from './refine';
import { merge1, resolveAll } from './testing';
import { both, kinds } from './swap-testing';

const HEAD = 'project p "P" 2027-01-04 +3m\nresource dev "Dev"\n';
const A = 'task a "A" {\n  effort 1d\n}\n';
const B = 'task b "B" {\n  effort 1d\n}\n';
const BASE = `${HEAD}${A}${B}`;
const text = (m: ReturnType<typeof merge1>): string => m.files.get('plan.tjp') ?? '';

describe('the same block added in two places', () => {
	it('is one added-twice conflict held at ours, without theirs’ copy', () => {
		const mine = 'task n "New task" {\n  effort 3h\n}\n';
		const yours = 'task n "New task" {\n  effort 2h\n}\n';
		const ours = `${HEAD}${mine}${A}${B}`;
		const theirs = `${HEAD}${A}${B}${yours}`;
		const m = merge1(BASE, ours, theirs);
		expect(m.conflicts.map((c) => [c.subject, c.base, c.ours, c.theirs, c.both])).toEqual([
			[
				{
					kind: 'block',
					owner: { kind: 'task', id: 'n', name: 'New task' },
					change: 'added-twice',
				},
				null,
				mine,
				yours,
				false,
			],
		]);
		expect(text(m)).toBe(ours);
		expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(`${HEAD}${yours}${A}${B}`);
		expect(merge1(BASE, theirs, ours).conflicts).toHaveLength(1);
	});

	it('keeps one copy of identical additions, cleanly', () => {
		const n = 'task n "N"\n';
		const m = merge1(BASE, `${HEAD}${n}${A}${B}`, `${HEAD}${A}${B}${n}`);
		expect(m.conflicts).toEqual([]);
		expect(text(m)).toBe(`${HEAD}${n}${A}${B}`);
	});

	const C = 'task c "C" {\n  effort 2d\n}\n';
	const count = (t: string | undefined): number => (t ?? '').split('task b "B"').length - 1;

	it('makes a task both sides moved to different places one conflict of the moves', () => {
		const ours = `${HEAD}${B}${A}${C}`;
		const theirs = `${HEAD}${A}${C}${B}`;
		const m = merge1(`${HEAD}${A}${B}${C}`, ours, theirs);
		expect(m.conflicts.map((c) => [c.subject, c.ours, c.theirs])).toEqual([
			[{ kind: 'text' }, `${B}${A}${C}`, `${A}${C}${B}`],
		]);
		expect(text(m)).toBe(ours);
		expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(theirs);
	});

	it('makes a task moved on one side and edited on the other a conflict, never a copy', () => {
		const edited = B.replace('1d', '4d');
		const m = merge1(`${HEAD}${A}${B}${C}`, `${HEAD}${B}${A}${C}`, `${HEAD}${A}${edited}${C}`);
		expect(m.conflicts).toHaveLength(1);
		expect(count(text(m))).toBe(1);
		expect(count(resolveAll(m, 'ours').get('plan.tjp'))).toBe(1);
		expect(count(resolveAll(m, 'theirs').get('plan.tjp'))).toBe(1);
		// Moved on one side only, with nothing else changed there: clean.
		const clean = merge1(`${HEAD}${A}${B}${C}`, `${HEAD}${B}${A}${C}`, `${HEAD}${A}${B}${C}`);
		expect(clean.conflicts).toEqual([]);
	});

	it('runs the declaration pass whenever both sides added lines', () => {
		const pre = (o: string, a: string, b: string): boolean => {
			const l = lined([o, a, b]);
			return bothAdded(l.regions);
		};
		expect(pre(BASE, `${BASE}# one\n`, `# two\n${BASE}`)).toBe(true);
		expect(pre(BASE, `${BASE}task n "N"\n`, BASE.replace('1d', '2d'))).toBe(true);
		expect(pre(BASE, `${BASE}task n "N"\n`, BASE.replace('  effort 1d\n', ''))).toBe(false);
	});
});

describe('one value said twice at different lines (review H1)', () => {
	const base =
		'project p "P" 2027-01-04 +3m\nresource dev "Dev"\ntask a "A" {\n  note "n"\n  effort 1d\n  allocate dev\n}\n';
	const after = (line: string, add: string): string => base.replace(line, `${line}\n  ${add}`);

	it('makes a single-valued statement both sides added at different lines one attribute conflict', () => {
		const ours = after('task a "A" {', 'priority 100');
		const theirs = after('  note "n"', 'priority 900');
		const m = merge1(base, ours, theirs);
		expect(m.conflicts.map((c) => [c.subject, c.base, c.ours, c.theirs])).toEqual([
			[
				{ kind: 'attribute', owner: { kind: 'task', id: 'a', name: 'A' }, attr: 'priority' },
				null,
				'priority 100',
				'priority 900',
			],
		]);
		expect(text(m)).toBe(ours);
		expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(
			ours.replace('priority 100', 'priority 900'),
		);
		expect(merge1(base, theirs, ours).conflicts).toHaveLength(1);
	});

	it.each([
		['start 2027-01-05', 'start 2027-01-06'],
		['complete 10', 'complete 90'],
		['duration 2d', 'length 3d'],
	])('also for %s and %s', (x, y) => {
		// No sizing criterion in this base: the sizing criteria are one value.
		const b = base.replace('  effort 1d\n', '');
		const add = (line: string, s: string): string => b.replace(line, `${line}\n  ${s}`);
		const m = merge1(b, add('task a "A" {', x), add('  allocate dev', y));
		expect(m.conflicts.map((c) => c.subject.kind)).toEqual(['attribute']);
	});

	it('covers a resource’s rate and the project’s timezone', () => {
		const res =
			'project p "P" 2027-01-04 +3m {\n  now 2027-01-04\n  currency "EUR"\n}\nresource dev "Dev" {\n  email "d@x"\n  efficiency 1\n}\n';
		const r = merge1(
			res,
			res.replace('resource dev "Dev" {', 'resource dev "Dev" {\n  rate 300'),
			res.replace('  efficiency 1', '  efficiency 1\n  rate 400'),
		);
		expect(
			r.conflicts.map((c) => [c.subject.kind === 'attribute' && c.subject.owner.id, c.ours]),
		).toEqual([['dev', 'rate 300']]);
		const t = merge1(
			res,
			res.replace('  now 2027-01-04', '  timezone "Europe/Berlin"\n  now 2027-01-04'),
			res.replace('  currency "EUR"', '  currency "EUR"\n  timezone "Europe/Paris"'),
		);
		expect(
			t.conflicts.map((c) => [c.subject.kind === 'attribute' && c.subject.owner.kind, c.ours]),
		).toEqual([['project', 'timezone "Europe/Berlin"']]);
	});

	it('merges additive statements added at different lines, keeping identical ones once', () => {
		const m = merge1(
			base,
			after('task a "A" {', 'depends x'),
			after('  allocate dev', 'depends y'),
		);
		expect(m.conflicts).toEqual([]);
		const same = merge1(
			base,
			after('task a "A" {', 'flags hot'),
			after('  allocate dev', 'flags hot'),
		);
		expect(same.conflicts).toEqual([]);
		expect(text(same)).toBe(after('task a "A" {', 'flags hot'));
		const one = merge1(
			base,
			after('task a "A" {', 'priority 5'),
			after('  allocate dev', 'priority 5'),
		);
		expect(one.conflicts).toEqual([]);
		expect(text(one)).toBe(after('task a "A" {', 'priority 5'));
	});
});

describe('resources are global (review L3)', () => {
	it('makes the same resource id added under two parents one added-twice conflict', () => {
		const base = 'project p "P" 2027-01-04 +3m\nresource t1 "T1" {\n}\nresource t2 "T2" {\n}\n';
		const ours = base.replace('resource t1 "T1" {\n', 'resource t1 "T1" {\n  resource ann "Ann"\n');
		const theirs = base.replace(
			'resource t2 "T2" {\n',
			'resource t2 "T2" {\n  resource ann "Ann B"\n',
		);
		const m = merge1(base, ours, theirs);
		expect(m.conflicts.map((c) => c.subject)).toEqual([
			{ kind: 'block', owner: { kind: 'resource', id: 'ann', name: 'Ann' }, change: 'added-twice' },
		]);
		expect(text(m)).toBe(ours);
	});
});

describe('a block moved to two places carries the base (review L6)', () => {
	it('holds the base block and its range in the base', () => {
		const A = 'task a "A" {\n  effort 1d\n}\n';
		const B = 'task b "B" {\n  effort 1d\n}\n';
		const C = 'task c "C" {\n  effort 2d\n}\n';
		const H = 'project p "P" 2027-01-04 +3m\n';
		// Moved apart far enough that the line merge is clean: the duplicate pass sees it.
		const pad = '# 1\n# 2\n# 3\n';
		const base = `${H}${A}${pad}${B}${pad}${C}`;
		const m = merge1(base, `${H}${B}${A}${pad}${pad}${C}`, `${H}${A}${pad}${pad}${C}${B}`);
		// Both sides moved it: one conflict, which carries the base's block.
		const c = m.conflicts[0];
		if (c?.subject.kind === 'block') {
			expect(c.subject).toEqual({
				kind: 'block',
				owner: { kind: 'task', id: 'b', name: 'B' },
				change: 'both-edited',
			});
			expect(c.base).toBe(B);
		} else expect(c?.base).toContain(B);
		expect(m.conflicts).toHaveLength(1);
	});
});

describe('a resource added at the top level by one side and inside another by the other (review round 5)', () => {
	const H = 'project p "P" 2027-01-04 +3m\n';
	const base = `${H}resource rev "Rev" {\n  resource a "A"\n}\ntask t "T" {\n  effort 1d\n  allocate rev\n}\n`;
	const top = (name: string): string => base.replace('task t', `resource joe "${name}"\ntask t`);
	const inRev = (name: string): string =>
		base.replace('  resource a "A"\n', `  resource a "A"\n  resource joe "${name}"\n`);
	const where = (t: string): string =>
		/resource rev "Rev" \{[^}]*resource joe/.test(t)
			? 'rev'
			: /^resource joe/m.test(t)
				? 'top'
				: '';

	for (const [label, theirs] of [
		['other names', 'Joe K'],
		['the same name', 'Joe'],
	] as const) {
		it(`each choice keeps its side's copy where it was (${label})`, () => {
			const m = merge1(base, top('Joe'), inRev(theirs));
			expect(m.conflicts.map((c) => c.subject.kind)).toEqual(['block']);
			expect(where(resolveAll(m, 'ours').get('plan.tjp') ?? '')).toBe('top');
			expect(where(resolveAll(m, 'theirs').get('plan.tjp') ?? '')).toBe('rev');
			const r = both(base, top('Joe'), inRev(theirs));
			expect(kinds(r.c)).toEqual(['block|added-twice']);
		});
	}

	it('added alike inside two different resources: the same conflict both ways (seed 1945794528)', () => {
		const two = `${H}resource rev "Rev" {\n  resource a "A"\n}\nresource s "S" {\n  rate 600.0\n}\n`;
		const joe = '  resource joe "Joe" {\n    efficiency 0.8\n  }\n';
		const ours = two.replace('  rate 600.0\n', `  rate 600.0\n${joe}`);
		const theirs = two.replace('  resource a "A"\n', `  resource a "A"\n${joe}`);
		const r = both(two, ours, theirs);
		expect(kinds(r.c)).toEqual(['block|added-twice']);
		const m = merge1(two, ours, theirs);
		expect(resolveAll(m, 'ours').get('plan.tjp')).toBe(ours);
		expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(theirs);
	});

	describe('with other edits between the two places (review round 6, rjBetween)', () => {
		const b2 = `${H}resource rev "Rev" {\n  resource a "A"\n}\nresource b "B"\ntask t "T" {\n  effort 1d\n  allocate rev\n}\ntask u "U" {\n  effort 1d\n  allocate b\n}\n`;
		const oursJoe = (t: string): string => t.replace('task t', 'resource joe "Joe"\ntask t');
		const theirsJoe = (t: string): string =>
			t.replace('  resource a "A"\n', '  resource a "A"\n  resource joe "Joe K"\n');

		it('merges the text between three-way: each choice keeps that side’s copy and both edits', () => {
			const ours = oursJoe(b2);
			const theirs = theirsJoe(b2).replace('resource b "B"', 'resource b "Bee"');
			const m = merge1(b2, ours, theirs);
			expect(m.conflicts.map((c) => c.subject)).toEqual([
				{ kind: 'block', owner: expect.anything(), change: 'added-twice' },
			]);
			expect(resolveAll(m, 'ours').get('plan.tjp')).toBe(ours.replace('"B"', '"Bee"'));
			expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(theirs);
			both(b2, ours, theirs);
		});

		it('two resources each side added at its own level are one conflict (review round 6, twoRes)', () => {
			const ours = b2.replace('task t', 'resource joe "Joe"\nresource kim "Kim"\ntask t');
			const theirs = b2.replace(
				'  resource a "A"\n',
				'  resource a "A"\n  resource joe "Joe K"\n  resource kim "Kim K"\n',
			);
			const m = merge1(b2, ours, theirs);
			expect(m.conflicts).toHaveLength(1);
			expect(resolveAll(m, 'ours').get('plan.tjp')).toBe(ours);
			expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(theirs);
			both(b2, ours, theirs);
		});

		it('is the whole file, a `text` conflict, only when another conflict lies between', () => {
			const ours = oursJoe(b2).replace('resource b "B"', 'resource b "Bea"');
			const theirs = theirsJoe(b2).replace('resource b "B"', 'resource b "Bee"');
			const m = merge1(b2, ours, theirs);
			expect(m.conflicts.map((c) => c.subject.kind)).toEqual(['text']);
			expect(resolveAll(m, 'ours').get('plan.tjp')).toBe(ours);
			expect(resolveAll(m, 'theirs').get('plan.tjp')).toBe(theirs);
			both(b2, ours, theirs);
		});
	});
});
