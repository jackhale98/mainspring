// SPDX-License-Identifier: GPL-2.0-or-later
// The checks of a target read in an older version (ADR-0018 decision 2; edits-rebase.ts): ranges by
// the untouched-span rule, subject ids by their declaration, view-built positions by the parent's
// child list, the shown indexes the dispatcher keeps, and `prepare` running them on a gesture's
// first call only.
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import '../tjp/edit/batch';
import '../tjp/edit/bookings';
import '../tjp/edit/freeze';
import '../tjp/edit/status-notes';
import { setupWorkspace } from '../tjp/edit/testing';
import type { EditIntent, IntentOf, SourceRange } from '../tjp/edit/types';
import type { SymbolIndex } from '../tjp/index';
import { changesIds, ID_CHANGES, prepare } from './edits-plan';
import { KEEP, Kept, rangeTarget, rebase, rebaser, subjectsOf } from './edits-rebase';
import type { Job } from './edits-types';
import { world, type World } from './rebase-testing';

const LEAVES = [
	'project p "P" 2026-01-05 +2m',
	'resource ann "Ann" {',
	'  leaves annual 2026-01-19 - 2026-01-23, sick 2026-02-02',
	'}',
	'',
].join('\n');
const ITEM = 'annual 2026-01-19 - 2026-01-23';

const TASKS = [
	'project p "P" 2026-01-05 +2m',
	'task a "A" {',
	'  effort 1d',
	'}',
	'task b "B" {',
	'  effort 1d',
	'}',
	'task g "G" {',
	'  task x "X"',
	'  task y "Y"',
	'  task z "Z"',
	'}',
	'',
].join('\n');

const at = (w: World, needle: string, nth = 0): SourceRange => {
	let from = -1;
	for (let i = 0; i <= nth; i++) from = w.text().indexOf(needle, from + 1);
	if (from < 0) throw new Error(`no ${needle}`);
	return { file: 'plan.tjp', from, to: from + needle.length };
};
const textOf = (w: World, r: SourceRange | null): string | null =>
	r && w.text().slice(r.from, r.to);
const effort = (task: string): IntentOf<'setAttr'> => ({
	type: 'setAttr',
	task,
	attr: 'effort',
	value: '2d',
});

describe('ranges: the untouched-span rule', () => {
	const mapped = (edit: (w: World, r: SourceRange) => void): string | null => {
		const w = world(LEAVES);
		const v0 = w.version();
		const r = at(w, ITEM);
		edit(w, r);
		return textOf(w, w.base(v0).mapRange(r, v0));
	};

	it('maps an item past insertions before and after it, and at either end', () => {
		expect(mapped((w) => w.type(0, 0, '# a\n'))).toBe(ITEM);
		expect(mapped((w) => w.type(w.text().length, w.text().length, '# z\n'))).toBe(ITEM);
		expect(mapped((w, r) => w.type(r.from, r.from, 'sick 2026-01-12, '))).toBe(ITEM);
		expect(mapped((w, r) => w.type(r.to, r.to, ', unpaid 2026-03-02'))).toBe(ITEM);
	});

	it('maps it past a deletion that ends at its start', () => {
		expect(mapped((w, r) => w.type(r.from - 'leaves '.length, r.from, 'leaves  '))).toBe(ITEM);
		expect(mapped((w, r) => w.type(r.from - 1, r.from, ''))).toBe(ITEM);
	});

	it('refuses a replacement inside the item, one covering it and an insertion inside it', () => {
		expect(mapped((w, r) => w.type(r.from + 7, r.from + 11, '2027'))).toBeNull();
		expect(mapped((w, r) => w.type(r.from - 1, r.to + 1, ' sick 2026-01-20 '))).toBeNull();
		expect(mapped((w, r) => w.type(r.from + 6, r.from + 6, ' '))).toBeNull();
		// The same text written over it counts as touched too.
		expect(mapped((w, r) => w.type(r.from, r.to, ITEM))).toBeNull();
	});

	it('refuses an item an edit rewrote, also once that edit is undone', () => {
		expect(
			mapped((w, r) =>
				w.apply({
					type: 'updateLeave',
					leave: { item: r, basedOn: w.version() },
					to: { type: 'annual', start: '2026-01-20', end: '2026-01-23' },
				}),
			),
		).toBeNull();
		expect(
			mapped((w, r) => {
				w.apply({
					type: 'updateLeave',
					leave: { item: r, basedOn: w.version() },
					to: { type: 'annual', start: '2026-01-20', end: '2026-01-23' },
				});
				w.history.undo();
				expect(w.text()).toBe(LEAVES);
			}),
		).toBeNull();
	});

	it('refuses a version below the log floor, and -1 (no index yet)', () => {
		const w = world(LEAVES, { logLimit: 4 });
		const v0 = w.version();
		const r = at(w, ITEM);
		for (let i = 0; i < 6; i++) w.type(0, 0, '#\n');
		expect(() => w.ws.changesSince(v0)).toThrow(RangeError);
		expect(w.base(v0).mapRange(r, v0)).toBeNull();
		expect(w.base(w.version()).mapRange(r, -1)).toBeNull();
	});

	it('rewrites a LeaveRef to the text now, or refuses it', () => {
		const w = world(LEAVES);
		const v0 = w.version();
		const r = at(w, ITEM);
		const intent: EditIntent = { type: 'removeLeave', leave: { item: r, basedOn: v0 } };
		w.type(0, 0, '# note\n');
		const now = rebase(intent, w.base(v0));
		expect(now).toEqual({
			type: 'removeLeave',
			leave: { item: at(w, ITEM), basedOn: w.version() },
		});
		w.type(at(w, ITEM).from, at(w, ITEM).from + 1, 'A');
		expect(rebase(intent, w.base(v0))).toBeNull();
	});
});

describe('a booking named by its range', () => {
	const PLAN = [
		'project p "P" 2026-01-05 +2m',
		'resource ann "Ann"',
		'task a "A" {',
		'  effort 5d',
		'  allocate ann',
		'  booking ann 2026-01-05, 2026-01-07 { sloppy 2 }',
		'}',
		'',
	].join('\n');
	const remove = (w: World, needle: string): IntentOf<'removeBooking'> => ({
		type: 'removeBooking',
		task: 'a',
		booking: at(w, needle),
		basedOn: w.version(),
	});

	it('is followed past edits elsewhere, and removed there', () => {
		const w = world(PLAN);
		const v0 = w.version();
		const i = remove(w, '2026-01-07');
		w.type(0, 0, '# note\n');
		const now = rebase(i, w.base(v0));
		expect(now).toEqual(remove(w, '2026-01-07'));
		if (now) w.apply(now);
		expect(w.text()).toBe('# note\n' + PLAN.replace(', 2026-01-07', ''));
	});

	it('is followed past work added to its line, and refused when its task is gone', () => {
		const w = world(PLAN);
		const v0 = w.version();
		const [first, second] = [remove(w, '2026-01-05'), remove(w, '2026-01-07')];
		const days = { start: '2026-01-06', end: '2026-01-07', scenario: null };
		w.apply({ type: 'addBooking', task: 'a', resource: 'ann', ...days });
		expect(w.text()).toContain('booking ann 2026-01-05 - 2026-01-07, 2026-01-07 {');
		expect(rebase(first, w.base(v0))).toEqual({ ...first, basedOn: w.version() });
		expect(rebase(second, w.base(v0))).toEqual({
			...second,
			booking: at(w, '2026-01-07', 1),
			basedOn: w.version(),
		});
		w.apply({ type: 'deleteTask', task: 'a' });
		expect(rebase(second, w.base(v0))).toBeNull();
	});
});

describe('a status note named by its range', () => {
	const PLAN = [
		'project p "P" 2026-01-05 +2m',
		'task a "A" {',
		'  journalentry 2026-01-06 "one"',
		'  journalentry 2026-01-07 "two"',
		'}',
		'',
	].join('\n');
	const target = (w: World, text: string) => ({
		task: 'a',
		at: at(w, `journalentry ${text}`),
		basedOn: w.version(),
	});
	const note = { date: '2026-01-07', headline: 'x', alert: null, author: null, details: null };

	it('is followed past a note removed beside it, then changed there', () => {
		const w = world(PLAN);
		const v0 = w.version();
		const [first, second] = [target(w, '2026-01-06 "one"'), target(w, '2026-01-07 "two"')];
		w.apply({ type: 'removeStatusNote', ...first });
		const change = { type: 'setStatusNote', ...second, note } as const;
		const now = rebase(change, w.base(v0));
		expect(now).toEqual({ ...change, ...target(w, '2026-01-07 "two"') });
		expect(rebase({ type: 'removeStatusNote', ...first }, w.base(v0))).toBeNull();
		if (now) w.apply(now);
		expect(w.text()).toBe(
			PLAN.replace('  journalentry 2026-01-06 "one"\n', '').replace('two', 'x'),
		);
	});

	it('is refused when its words changed since, or its task is gone', () => {
		const w = world(PLAN);
		const v0 = w.version();
		const second = { type: 'removeStatusNote', ...target(w, '2026-01-07 "two"') } as const;
		w.apply({ type: 'setStatusNote', ...target(w, '2026-01-07 "two"'), note });
		expect(rebase(second, w.base(v0))).toBeNull();
		w.apply({ type: 'deleteTask', task: 'a' });
		expect(rebase(second, w.base(v0))).toBeNull();
	});

	it('is what the queue orders by', () => {
		const w = world(PLAN);
		const t = target(w, '2026-01-06 "one"');
		const ref = { item: t.at, basedOn: t.basedOn };
		expect(rangeTarget({ type: 'removeStatusNote', ...t })).toEqual(ref);
		expect(rangeTarget({ type: 'setStatusNote', ...t, note })).toEqual(ref);
		expect(rangeTarget({ type: 'addStatusNote', task: 'a', note })).toBeNull();
		// `at` is a time here, not a range.
		expect(rangeTarget({ type: 'setBaseline', name: 'b', at: 0, tasks: [] })).toBeNull();
	});
});

describe('subject ids', () => {
	it('refuses the rename chain: a to c, then b to a', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'renameTask', task: 'a', name: 'C', id: 'c' });
		w.apply({ type: 'renameTask', task: 'b', name: 'A', id: 'a' });
		expect(w.fresh().tasks.get('a')?.name).toBe('A');
		expect(rebase(effort('a'), w.base(v0))).toBeNull();
		expect(w.base(v0).isSame('task', 'a')).toBe(false);
		// The other id of the chain no longer exists: the edit API refuses it as before.
		expect(rebase(effort('b'), w.base(v0))).toEqual(effort('b'));
		expect(w.base(v0).isSame('task', 'b')).toBe(false);
	});

	it('refuses a task deleted and another renamed into its place, passes one moves went past', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'deleteTask', task: 'a' });
		w.apply({ type: 'renameTask', task: 'b', name: 'B', id: 'a' });
		expect(rebase(effort('a'), w.base(v0))).toBeNull();
		// Its siblings moved past it (their text deleted and written again around it), then typing:
		// its start still maps onto it.
		const m = world(TASKS);
		const v1 = m.version();
		m.apply({ type: 'moveTask', task: 'g.x', parent: 'g', index: 2 });
		m.apply({ type: 'moveTask', task: 'g.y', parent: 'g', index: 2 });
		m.type(0, 0, '# note\n');
		expect(rebase(effort('g.z'), m.base(v1))).toEqual(effort('g.z'));
	});

	it('refuses it when undo and redo make the chain too', () => {
		const w = world(TASKS);
		w.apply({ type: 'renameTask', task: 'a', name: 'C', id: 'c' });
		w.apply({ type: 'renameTask', task: 'b', name: 'A', id: 'a' });
		w.history.undo();
		w.history.undo();
		const v = w.publish();
		w.history.redo();
		w.history.redo();
		expect(rebase(effort('a'), w.base(v))).toBeNull();
	});

	it('keeps the scenario of an edit, and one gone since is refused when the edit is made', () => {
		const top = 'project p "P" 2026-01-05 +3m { scenario plan "Plan" { scenario actual "A" } }\n';
		const w = world(`${top}task a "A" { duration 1d }\n`);
		const v0 = w.version();
		const set: EditIntent = {
			type: 'setAttr',
			task: 'a',
			attr: 'duration',
			value: '2d',
			scenario: 'actual',
		};
		const add: EditIntent = { type: 'addScenario', id: 'late', name: 'Late', parent: 'actual' };
		w.type(0, 0, '# x\n');
		for (const i of [set, add]) expect(rebase(i, w.base(v0))).toEqual(i);
		const gone = ' { scenario actual "A" }';
		const at = w.text().indexOf(gone);
		w.type(at, at + gone.length, '');
		const now = rebase(set, w.base(v0));
		expect(now).toEqual(set);
		const s = setupWorkspace(w.ws);
		expect(applyIntent(s.snap, s.index, set)).toMatchObject({ reason: 'unknown-target' });
	});

	it('passes a same-parent reorder followed by setAttr', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'moveTask', task: 'g.z', parent: 'g', index: 0 });
		expect(w.kept.ids(v0)).toBe(false);
		expect(rebase(effort('g.x'), w.base(v0))).toEqual(effort('g.x'));
		// Typing elsewhere can change ids, so the declarations are compared: still the same.
		w.type(0, 0, '# note\n');
		expect(w.kept.ids(v0)).toBe(true);
		expect(rebase(effort('g.x'), w.base(v0))).toEqual(effort('g.x'));
		expect(w.base(v0).isSame('task', 'g.x')).toBe(true);
	});

	it('passes an id taken from an add outcome (not in the shown index)', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'addTask', parent: null, index: 0, id: 'n', name: 'N' });
		expect(rebase(effort('n'), w.base(v0))).toEqual(effort('n'));
	});

	it('refuses when the shown index is no longer kept', () => {
		const w = world(TASKS);
		const v0 = w.version();
		for (let i = 0; i < KEEP; i++) {
			w.type(0, 0, '#\n');
			w.publish();
		}
		expect(w.kept.shown(v0)).toBeUndefined();
		expect(rebase(effort('a'), w.base(v0))).toBeNull();
		// Nothing that changes ids since: no shown index is needed.
		const w2 = world(TASKS);
		const v1 = w2.version();
		for (let i = 0; i < KEEP; i++) {
			w2.apply({ ...effort('b'), value: `${i + 2}d` });
			w2.publish();
		}
		expect(rebase(effort('a'), w2.base(v1))).toEqual(effort('a'));
	});

	it('needs no check on the fresh version, nor before anything was published', () => {
		const w = world(TASKS, { publish: false });
		const v0 = w.version();
		w.apply({ type: 'renameTask', task: 'a', name: 'C', id: 'c' });
		w.apply({ type: 'renameTask', task: 'b', name: 'A', id: 'a' });
		expect(rebase(effort('a'), w.base(v0))).toEqual(effort('a'));
		expect(rebase(effort('a'), w.base(w.version()))).toEqual(effort('a'));
	});

	it('fails declarations a block cannot tell apart once ids may have moved', () => {
		const SHARED = {
			entry: 'plan.tjp',
			files: {
				'plan.tjp':
					'project p "P" 2026-01-05 +1m\ntask g1 "G1"\ntask g2 "G2"\n' +
					'include "t.tji" { taskprefix g1 }\ninclude "t.tji" { taskprefix g2 }\n',
				't.tji': 'task t "T" {\n  effort 1d\n}\n',
			},
		};
		const w = world(SHARED);
		const v0 = w.version();
		expect(w.fresh().tasks.get('g1.t')?.sharedWith).toEqual(['g2.t']);
		w.apply({ type: 'renameTask', task: 'g1', name: 'Group one' });
		expect(rebase(effort('g1.t'), w.base(v0))).toEqual(effort('g1.t'));
		w.type(0, 0, '# note\n');
		expect(rebase(effort('g1.t'), w.base(v0))).toBeNull();
		// A task only a macro declares (with engine hints) has the call site as its block.
		const m = world(TASKS);
		const v1 = m.version();
		m.type(0, 0, '# note\n');
		const real = m.fresh();
		const a = real.tasks.get('a');
		if (!a) throw new Error('no a');
		const tasks = new Map(real.tasks).set('a', { ...a, expandedOnly: true });
		const fake = { ...real, tasks };
		expect(rebase(effort('a'), rebaser(m.ws, m.kept, m.ws.snapshot(), fake, v1))).toBeNull();
		expect(rebase(effort('a'), rebaser(m.ws, m.kept, m.ws.snapshot(), real, v1))).toEqual(
			effort('a'),
		);
	});

	it('names every id an intent acts on, but not a parent', () => {
		expect(subjectsOf({ type: 'replaceAllocation', task: 't', from: 'r1', to: 'r2' })).toEqual([
			['t'],
			['r1', 'r2'],
		]);
		expect(subjectsOf({ type: 'addDepends', task: 's', target: 'p' })).toEqual([['s', 'p'], []]);
		expect(subjectsOf({ type: 'allocate', task: 't', resources: ['a', 'b'] })).toEqual([
			['t'],
			['a', 'b'],
		]);
		expect(
			subjectsOf({
				type: 'setWorkingHours',
				scope: { kind: 'resource', resource: 'r' },
				days: ['mon'],
				hours: 'off',
			}),
		).toEqual([[], ['r']]);
		expect(subjectsOf({ type: 'addTask', parent: 'g', index: 0, name: 'N' })).toEqual([[], []]);
		expect(
			subjectsOf({ type: 'addTask', parent: null, index: 0, name: 'N', people: ['r'] }),
		).toEqual([[], ['r']]);
		const days = { start: '2026-01-05', end: '2026-01-07', scenario: null };
		expect(subjectsOf({ type: 'addBooking', task: 't', resource: 'r', ...days })).toEqual([
			['t'],
			['r'],
		]);
		const booking = { file: 'plan.tjp', from: 0, to: 1 };
		expect(subjectsOf({ type: 'removeBooking', task: 't', booking, basedOn: 0 })).toEqual([
			['t'],
			[],
		]);
		const custom = { type: 'setCustomAttr', attr: 'Issue', value: null } as const;
		expect(subjectsOf({ ...custom, kind: 'task', id: 't' })).toEqual([['t'], []]);
		expect(subjectsOf({ ...custom, kind: 'resource', id: 'r' })).toEqual([[], ['r']]);
		const options = { alternatives: ['b'], select: null, persistent: true, mandatory: false };
		expect(subjectsOf({ type: 'setAllocation', task: 't', resource: 'a', ...options })).toEqual([
			['t'],
			['a', 'b'],
		]);
		const limit = { type: 'setLimit', limit: 'dailymax', value: '6h' } as const;
		expect(subjectsOf({ ...limit, of: 'task', id: 't' })).toEqual([['t'], []]);
		expect(subjectsOf({ ...limit, of: 'resource', id: 'r' })).toEqual([[], ['r']]);
		for (const type of ['assignShift', 'removeShift'] as const)
			expect(subjectsOf({ type, resource: 'r', shift: 's', ...days })).toEqual([[], ['r']]);
		expect(subjectsOf({ type: 'setLinkEnds', task: 's', target: 'p', from: 'end' })).toEqual([
			['s', 'p'],
			[],
		]);
		expect(subjectsOf({ type: 'replacePerson', from: 'a', to: 'b' })).toEqual([[], ['a', 'b']]);
		const flag = { type: 'setResourceFlag', resource: 'r', flag: 'x', on: true } as const;
		expect(subjectsOf(flag)).toEqual([[], ['r']]);
		expect(subjectsOf({ type: 'moveResource', resource: 'r', parent: 'g', index: 0 })).toEqual([
			[],
			['r'],
		]);
	});
});

describe('positions: the parent and its children', () => {
	const move = (index: number): EditIntent => ({ type: 'moveTask', task: 'a', parent: 'g', index });

	it('passes an unchanged child list', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply(effort('g.y'));
		w.type(0, 0, '# note\n');
		expect(rebase(move(1), w.base(v0))).toEqual(move(1));
		const add: EditIntent = { type: 'addTask', parent: 'g', index: 3, name: 'N' };
		expect(rebase(add, w.base(v0))).toEqual(add);
		// The moved item is left out: moving it within the parent does not count.
		const w2 = world(TASKS);
		const v1 = w2.version();
		w2.apply({ type: 'moveTask', task: 'g.y', parent: 'g', index: 0 });
		const again: EditIntent = { type: 'moveTask', task: 'g.y', parent: 'g', index: 2 };
		expect(rebase(again, w2.base(v1))).toEqual(again);
	});

	it('refuses siblings that swapped declarations but kept their ids and order', () => {
		const w = world(TASKS);
		const v0 = w.version();
		// y before x, then typed: the first becomes x and the second y again.
		w.apply({ type: 'moveTask', task: 'g.y', parent: 'g', index: 0 });
		const y = w.text().indexOf('task y') + 5;
		w.type(y, y + 1, 'x');
		const x = w.text().indexOf('task x', y + 1) + 5;
		w.type(x, x + 1, 'y');
		expect(w.fresh().tasks.get('g')?.children).toEqual(['g.x', 'g.y', 'g.z']);
		expect(w.fresh().tasks.get('g.x')?.name).toBe('Y');
		const add: EditIntent = { type: 'addTask', parent: 'g', index: 1, name: 'N' };
		expect(rebase(add, w.base(v0))).toBeNull();
	});

	it('refuses a reordered or renamed sibling, or an added one', () => {
		const reordered = world(TASKS);
		const v0 = reordered.version();
		reordered.apply({ type: 'moveTask', task: 'g.z', parent: 'g', index: 0 });
		expect(rebase(move(1), reordered.base(v0))).toBeNull();

		const renamed = world(TASKS);
		const v1 = renamed.version();
		renamed.apply({ type: 'renameTask', task: 'g.y', name: 'W', id: 'w' });
		expect(rebase(move(1), renamed.base(v1))).toBeNull();

		const added = world(TASKS);
		const v2 = added.version();
		added.apply({ type: 'addTask', parent: 'g', index: 0, name: 'N' });
		expect(rebase(move(1), added.base(v2))).toBeNull();
	});

	it('checks the top level and resources the same way', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'moveTask', task: 'b', parent: null, index: 0 });
		const top: EditIntent = { type: 'moveTask', task: 'g', parent: null, index: 0 };
		expect(rebase(top, w.base(v0))).toBeNull();
		const r = world(
			'project p "P" 2026-01-05 +1m\nresource a "A"\nresource b "B"\nresource c "C"\n',
		);
		const v1 = r.version();
		r.apply({ type: 'moveResource', resource: 'c', parent: null, index: 0 });
		const res: EditIntent = { type: 'moveResource', resource: 'a', parent: null, index: 1 };
		expect(rebase(res, r.base(v1))).toBeNull();
		expect(rebase({ ...res, resource: 'c' }, r.base(v1))).toEqual({ ...res, resource: 'c' });
	});

	it('refuses a parent whose id now names another declaration', () => {
		// Typed: the container g becomes h, then b becomes g.
		const w = world(TASKS);
		const v0 = w.version();
		const g = at(w, 'task g').from + 'task '.length;
		w.type(g, g + 1, 'h');
		const b = at(w, 'task b').from + 'task '.length;
		w.type(b, b + 1, 'g');
		expect(w.fresh().tasks.get('g')?.name).toBe('B');
		const add: EditIntent = { type: 'addTask', parent: 'g', index: 0, name: 'N' };
		expect(rebase(add, w.base(v0))).toBeNull();
	});
});

describe('what can change ids', () => {
	it('classifies typing, intents and history entries', () => {
		const of = (i: EditIntent | { type: 'text'; file: string }): { readonly type: string } => i;
		expect(changesIds('typing')).toBe(true);
		expect(changesIds('intent')).toBe(true);
		expect(changesIds('format', { type: 'format' })).toBe(false);
		expect(changesIds('intent', effort('a'))).toBe(false);
		expect(changesIds('intent', of({ type: 'moveTask', task: 'g.x', parent: 'g', index: 0 }))).toBe(
			false,
		);
		expect(
			changesIds('intent', of({ type: 'moveTask', task: 'g.x', parent: null, index: 0 })),
		).toBe(true);
		expect(changesIds('history', of({ type: 'renameTask', task: 'a', name: 'B', id: 'b' }))).toBe(
			true,
		);
		expect(changesIds('history', of({ type: 'text', file: 'plan.tjp' }))).toBe(true);
		for (const type of ['addTask', 'deleteTask', 'addResource', 'deleteResource', 'gapToTask']) {
			expect(changesIds('intent', { type })).toBe(true);
		}
		// A type the table does not know (a future intent) counts as one that can change ids.
		expect(changesIds('intent', { type: 'someNewIntent' })).toBe(true);
	});

	it('classifies every intent type, exhaustively', () => {
		const ids = new Set([
			'text',
			'addTask',
			'deleteTask',
			'addResource',
			'deleteResource',
			'gapToTask',
			'addInclude',
		]);
		const types = Object.keys(ID_CHANGES);
		// Every EditIntent type and `text` (the table's type checks that none is missing).
		expect(types).toHaveLength(64);
		for (const type of types) {
			const plain = type === 'moveTask' || type === 'renameTask' ? false : ids.has(type);
			const i = type === 'moveTask' ? { type, task: 'g.x', parent: 'g' } : { type };
			expect([type, changesIds('history', i)]).toEqual([type, plain]);
		}
	});

	it('keeps the last KEEP published indexes', () => {
		const kept = new Kept(0);
		const idx = (version: number) => ({ version }) as SymbolIndex;
		const all = [0, 1, 2, 3, 4, 5].map(idx);
		for (const i of all) kept.publish(i);
		kept.publish(all[5] as SymbolIndex);
		// A result republishes version 5 with new hints: it replaces the one kept, one per version.
		const again = idx(5);
		kept.publish(again);
		expect(kept.shown(5)).toBe(again);
		expect([0, 1, 2, 3, 4, 5].map((v) => kept.shown(v)?.version)).toEqual([
			undefined,
			undefined,
			2,
			3,
			4,
			5,
		]);
		expect(new Kept(0).shown(0)).toBeNull();
	});
});

describe('prepare checks a gesture’s first call only', () => {
	it('lets a later call through on the gesture’s base, and refuses a first call', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.apply({ type: 'renameTask', task: 'a', name: 'C', id: 'c' });
		w.apply({ type: 'renameTask', task: 'b', name: 'A', id: 'a' });
		const fresh = w.fresh();
		const deps = {
			workspace: w.ws,
			runner: { ensureIndex: () => fresh, subscribe: () => () => undefined },
		};
		const job = (gesture?: Job['gesture']): Job => ({
			seq: 1,
			basedOn: v0,
			preview: undefined,
			kind: 'intent',
			intent: effort('a'),
			o: { label: { text: 'E', approx: false } },
			...(gesture ? { gesture } : {}),
		});
		expect(prepare(deps, w.kept, job())).toMatchObject({
			status: 'done',
			outcome: { status: 'refused', reason: 'target-changed' },
		});
		const base = { snap: w.ws.snapshot(), index: fresh };
		const g = { base, applied: null, broken: false };
		// A gesture whose edit was taken out to be replaced: a later call (#run passes `later`).
		expect(prepare(deps, w.kept, job(g), undefined, true).status).toBe('ready');
		// Its dry run on the gesture's base.
		expect(prepare(deps, w.kept, job(g), base).status).toBe('ready');
		// A gesture with a base but nothing of it in the text (back at zero): checked again.
		expect(prepare(deps, w.kept, job(g)).status).toBe('done');
	});

	it('locates a refused leave at its old range, in the version it was read in', () => {
		const w = world(LEAVES);
		const v0 = w.version();
		const r = at(w, ITEM);
		w.type(r.from + 1, r.from + 2, 'N');
		const fresh = w.fresh();
		const deps = {
			workspace: w.ws,
			runner: { ensureIndex: () => fresh, subscribe: () => () => undefined },
		};
		const p = prepare(deps, w.kept, {
			seq: 1,
			basedOn: v0,
			preview: undefined,
			kind: 'intent',
			intent: { type: 'removeLeave', leave: { item: r, basedOn: v0 } },
			o: { label: { text: 'R', approx: false } },
		});
		expect(p).toMatchObject({
			status: 'done',
			outcome: { status: 'refused', reason: 'target-changed', at: [] },
			at: { ...r, version: v0 },
		});
	});
});

describe('a freeze: any change of the text since', () => {
	const FREEZE = (basedOn: number): IntentOf<'freeze'> => ({
		type: 'freeze',
		until: '2026-01-07',
		scenario: 'plan',
		work: [],
		starts: [],
		basedOn,
	});
	const both = (w: World, basedOn: number): (EditIntent | null)[] => {
		const base = w.base(w.version());
		const i = FREEZE(basedOn);
		return [rebase(i, base), rebase({ type: 'batch', intents: [effort('a'), i] }, base)];
	};

	it('refuses it, alone and in a batch, also when the change is far from every id', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.type(w.text().length, w.text().length, '# z\n');
		expect(both(w, v0)).toEqual([null, null]);
	});

	it('takes the version of now when nothing changed, or only its file was added', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.ws.addFile('plan-bookings.tji', '');
		expect(w.version()).toBeGreaterThan(v0);
		const now = FREEZE(w.fresh().version);
		expect(both(w, v0)).toEqual([now, { type: 'batch', intents: [effort('a'), now] }]);
	});

	it('names no range', () => {
		expect(rangeTarget(FREEZE(1))).toBeNull();
	});

	it('is refused by prepare, though the call names a later version', () => {
		const w = world(TASKS);
		const v0 = w.version();
		w.type(0, 0, '# a\n');
		const fresh = w.fresh();
		const deps = {
			workspace: w.ws,
			runner: { ensureIndex: () => fresh, subscribe: () => () => undefined },
		};
		const p = prepare(deps, w.kept, {
			seq: 1,
			basedOn: w.version(),
			preview: undefined,
			kind: 'intent',
			intent: FREEZE(v0),
			o: { label: { text: 'F', approx: false } },
		});
		expect(p).toMatchObject({
			status: 'done',
			outcome: { status: 'refused', reason: 'target-changed' },
		});
	});
});
