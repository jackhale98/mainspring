// SPDX-License-Identifier: GPL-2.0-or-later
// Swapping ours and theirs gives the same conflicts (merge.property.test.ts), in the shapes random
// runs found where it did not: a block plan's hold or kept twin (check.ts) beside the other side's
// change at the same place made a clean run one way round and a failed plan (a whole-block or
// top-level conflict) the other.
import { describe, expect, it } from 'vitest';
import { merge1 } from './testing';
import type { MergeConflict } from './types';

const H = 'project p "P" 2027-01-04 +3m\n';

/** A conflict as both orders must agree on it: ours and theirs swapped for the second order. */
const said = (c: MergeConflict, swap: boolean): string => {
	const s = c.subject;
	const flip = { 'deleted-ours': 'deleted-theirs', 'deleted-theirs': 'deleted-ours' } as const;
	const change = (x: string): string =>
		swap && (x === 'deleted-ours' || x === 'deleted-theirs') ? flip[x] : x;
	const what = s.kind === 'attribute' ? s.attr : s.kind === 'text' ? '' : change(s.change);
	return `${s.kind}|${what}|${c.base}|${swap ? c.theirs : c.ours}|${swap ? c.ours : c.theirs}`;
};

/** Both orders' merges, checked to give the same conflicts. */
function both(base: string, a: string, b: string): { ab: string; ba: string; c: string[] } {
	const ab = merge1(base, a, b);
	const ba = merge1(base, b, a);
	const c = ab.conflicts.map((x) => said(x, false)).sort();
	expect(ba.conflicts.map((x) => said(x, true)).sort()).toEqual(c);
	return { ab: ab.files.get('plan.tjp') ?? '', ba: ba.files.get('plan.tjp') ?? '', c };
}

const count = (text: string, re: RegExp): number => text.match(re)?.length ?? 0;

describe('a held addition beside the other side’s change of a statement (seeds 1862099294, 1765769972, 190978212)', () => {
	it('one side adds an attribute above a statement the other replaces by that attribute', () => {
		const base = `${H}resource bob "Bob" {\n  rate 100\n}\n`;
		const a = `${H}resource bob "Bob" {\n  efficiency 1\n  rate 100\n}\n`;
		const b = `${H}resource bob "Bob" {\n  efficiency 0.8\n}\n`;
		const r = both(base, a, b);
		expect(r.c).toEqual(['attribute|efficiency|null|efficiency 1|efficiency 0.8']);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /\befficiency\b/g)).toBe(1);
			expect(text).not.toContain('rate 100');
		}
	});

	it('one side adds working hours below a statement the other replaces by clashing hours', () => {
		const base = `${H}resource ana "Ana" {\n  rate 85.5\n}\n`;
		const a = `${H}resource ana "Ana" {\n  rate 85.5\n  workinghours tue 10:00 - 15:00\n}\n`;
		const b = `${H}resource ana "Ana" {\n  workinghours tue, fri 9:00 - 17:00\n}\n`;
		const r = both(base, a, b);
		expect(r.c).toEqual([
			'attribute|workinghours|null|workinghours tue 10:00 - 15:00|workinghours tue, fri 9:00 - 17:00',
		]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /\bworkinghours\b/g)).toBe(1);
			expect(text).not.toContain('rate');
		}
	});

	it('one side adds a task beside one the other deletes, the other adds it elsewhere', () => {
		const sketch = '  task sketch "Sketch" {\n    effort 4d\n  }\n';
		const review = '  task review "Review" {\n    effort 3d\n  }\n';
		const zed = (d: string): string => `  task zed "New task" {\n    duration ${d}\n  }\n`;
		const wrap = (body: string): string => `${H}task design "Design" {\n${body}}\n`;
		const r = both(
			wrap(sketch + review),
			wrap(sketch + zed('12h') + review),
			wrap(zed('8h') + sketch),
		);
		expect(r.c.map((c) => c.split('|').slice(0, 2).join('|'))).toEqual(['block|added-twice']);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /task zed/g)).toBe(1);
			expect(text).not.toContain('review');
			expect(text).toContain('task sketch');
		}
	});
});

describe('a held addition where the other side added an independent statement too (seed 1724370402)', () => {
	it('both add a resource with one id after the project, one side another resource as well', () => {
		const base = `${H}\ntask t "T" {\n  effort 1d\n}\n`;
		const at = (add: string): string => base.replace(H, H + add);
		const r = both(
			base,
			at('resource lou "Gus" {\n  email "a@example.org"\n}\n'),
			at('resource hal "Ida"\nresource lou "Kim" {\n  email "b@example.org"\n}\n'),
		);
		expect(r.c.map((c) => c.split('|').slice(0, 2).join('|'))).toEqual(['block|added-twice']);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /resource lou/g)).toBe(1);
			expect(count(text, /resource hal "Ida"/g)).toBe(1);
		}
	});
});

describe('an identical addition kept once beside the other side’s own addition (seed 1387402344)', () => {
	it('at the top level: both add a flag, one side a task after it; clean both ways', () => {
		const base = `${H}resource kai "Kai"\n\ntask p "P" {\n  effort 1d\n}\n`;
		const at = (add: string): string => base.replace('"Kai"\n', `"Kai"\n${add}`);
		const r = both(
			base,
			at('flags frozen\n\ntask zed "Z" {\n  duration 4h\n}\n'),
			at('flags frozen\n'),
		);
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /flags frozen/g)).toBe(1);
			expect(count(text, /task zed/g)).toBe(1);
		}
	});

	it('in a task: both add a flag, one side a subtask after it; clean both ways', () => {
		const base = `${H}task t "T" {\n  task a "A" {\n    effort 1d\n  }\n}\n`;
		const at = (add: string): string => base.replace('"T" {\n', `"T" {\n${add}`);
		const r = both(
			base,
			at('  flags frozen\n  task z "Z" {\n    effort 2d\n  }\n'),
			at('  flags frozen\n'),
		);
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /flags frozen/g)).toBe(1);
			expect(count(text, /task z "Z"/g)).toBe(1);
		}
	});

	it('the copy with a comment is kept, whichever side has it', () => {
		const base = `${H}task t "T" {\n  task a "A" {\n    effort 1d\n  }\n}\n`;
		const at = (add: string): string => base.replace('"T" {\n', `"T" {\n${add}`);
		const r = both(
			base,
			at('  flags frozen\n  task z "Z" {\n    effort 2d\n  }\n'),
			at('  flags frozen # why\n'),
		);
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /flags frozen # why/g)).toBe(1);
			expect(count(text, /flags frozen/g)).toBe(1);
			expect(count(text, /task z "Z"/g)).toBe(1);
		}
	});
});

describe('an identical addition kept once at the start of a conflict both sides added (seed 1890115734)', () => {
	it('the shared statement is outside the conflict, whichever side is ours', () => {
		const base = `${H}resource tom "Tom" {\n}\n`;
		const at = (add: string): string => base.replace('"Tom" {\n', `"Tom" {\n${add}`);
		const r = both(
			base,
			at('  rate 120.5\n  resource ida "Ida" {\n    efficiency 1.2\n  }\n'),
			at('  rate 120.5\n  leaves special "Offsite" 2026-02-13 +1d\n'),
		);
		expect(r.c.map((c) => c.split('|').slice(0, 2).join('|'))).toEqual(['block|both-edited']);
		for (const text of [r.ab, r.ba]) expect(count(text, /rate 120\.5/g)).toBe(1);
	});
});

describe('an identical addition kept once elsewhere than the other side’s copy (seed 1920630968)', () => {
	it('one side adds it after a statement, the other at the top and deletes that statement', () => {
		const head = (top: string, body: string): string =>
			`project p "P" 2027-01-04 +3m {\n${top}  now 2027-01-04\n${body}  weekstartsmonday\n}\n`;
		const r = both(
			head('', '  timezone "UTC"\n'),
			head('', '  timezone "UTC"\n  currency "EUR"\n'),
			head('  currency "EUR"\n', ''),
		);
		expect(r.c).toEqual([]);
		for (const text of [r.ab, r.ba]) {
			expect(count(text, /currency "EUR"/g)).toBe(1);
			expect(text).not.toContain('timezone');
		}
	});
});

describe('an identical addition kept once beside a block one side deleted and the other changed (seed 1446471058)', () => {
	it('the shared task is outside the deletion conflict, whichever side is ours', () => {
		const review = (effort: string): string =>
			`task review "Review" {\n  task a "A" {\n    effort ${effort}\n  }\n}\n`;
		const zed = 'task zed "New task" {\n  duration 9h\n}\n';
		const tail = 'task demo "Demo" {\n  duration 6h\n}\n';
		const r = both(
			`${H}${review('1d')}${tail}`,
			`${H}${review('2d')}${zed}${tail}`,
			`${H}${zed}${tail}`,
		);
		expect(r.c.map((c) => c.split('|').slice(0, 2).join('|'))).toEqual(['block|deleted-theirs']);
		expect(r.c[0]).not.toContain('task zed');
		for (const text of [r.ab, r.ba]) expect(count(text, /task zed/g)).toBe(1);
	});
});

describe('an identical addition kept once inside a run both sides changed (seed 1525194756)', () => {
	it('is one conflict over the run, each side offered with its own copy, whichever side is ours', () => {
		const head = (body: string): string => `project p "P" 2027-01-04 +3m {\n${body}}\n`;
		const r = both(
			head('  now 2027-01-04\n'),
			head('  timeformat "%Y-%m-%d"\n  currency "EUR"\n  now 2027-01-04\n'),
			head('  currency "EUR"\n'),
		);
		expect(r.c).toEqual([
			'block|both-edited|  now 2027-01-04\n' +
				'|  timeformat "%Y-%m-%d"\n  currency "EUR"\n  now 2027-01-04\n|  currency "EUR"\n',
		]);
		for (const text of [r.ab, r.ba]) expect(count(text, /currency "EUR"/g)).toBe(1);
	});
});

describe('a held addition at the end of a run that conflicts on other statements (seed 155298)', () => {
	it('the hold is its own conflict beside the run’s, whichever side is ours', () => {
		const top = `${H}resource ann "Ann"\n`;
		const tail = 'task t "T" {\n  effort 1d\n}\n';
		const kim = (body: string): string => `resource kim "Kim" {\n  ${body}\n}\n`;
		const r = both(
			`${top}${tail}`,
			`${top}leaves holiday "Offsite" 2027-02-08\n${tail}${kim('efficiency 1.2')}`,
			`${top}${kim('email "kim@example.org"')}resource gus "Gus"\n${tail}`,
		);
		expect(r.c.map((c) => c.split('|').slice(0, 2).join('|')).sort()).toEqual([
			'block|added-twice',
			'text|',
		]);
		for (const text of [r.ab, r.ba]) expect(count(text, /resource kim/g)).toBe(1);
	});
});
