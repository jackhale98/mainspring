// SPDX-License-Identifier: GPL-2.0-or-later
// setLinkEnds (phase-5.md 5.4). The model keeps every link with its gap, whichever task holds it:
// - a link from the predecessor's end or start is the successor's `depends` item, and only that item
//   changes, by the word `onstart` or `onend`;
// - finish to finish is an item of the predecessor's `precedes`, so the one in `depends` goes. Whether
//   such work still fits before the successor's end needs the schedule: golden plans only.
// A generated plan has no link from a start, so some cases give it one first (`Drawn.prior`). Such a
// link is from a task without an effort there: TaskJuggler moves the start of one whose people are
// not free at first, and then gives an error for the link. Nor is it one between two milestones, which
// TaskJuggler takes for a loop when they are in one group.
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import { insertZone, listEndZone, stmtZone, type Facts, type ItemF, type Rg } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Drawn, Family } from './types';
import { hasSizing, isLeaf, own } from './util';
import '../../../src/lib/tjp/edit/link-ends';

type Ends = Extract<EditIntent, { type: 'setLinkEnds' }>;
interface Link {
	readonly task: string;
	readonly target: string;
	readonly item: ItemF;
}

const links = (f: Facts): Link[] =>
	f.tasks.flatMap((t) =>
		own(t, 'depends')
			.filter((s) => !s.macro)
			.flatMap((s) => s.items ?? [])
			.filter((i) => i.target !== null && f.byId.has(i.target))
			.map((item) => ({ task: t.id, target: item.target as string, item })),
	);

const fixed = (f: Facts, id: string): boolean => {
	const t = f.byId.get(id);
	return t !== undefined && isLeaf(t) && own(t, 'effort').length === 0;
};

/** `milestone`, or a leaf without a size, which TaskJuggler makes one. */
const isPoint = (f: Facts, id: string): boolean => {
	const t = f.byId.get(id);
	return t !== undefined && isLeaf(t) && !hasSizing(t);
};

function draw(f: Facts, rng: Rng): Drawn | null {
	const all = links(f).filter((l) => !f.frameDates || fixed(f, l.target));
	if (all.length === 0) return null;
	const { task, target, item } = rng.pick(all);
	const intent: Ends = { type: 'setLinkEnds', task, target, from: 'start' };
	if (rng.chance(0.08))
		return {
			intent: { ...intent, to: 'end' },
			mustRefuse: ['unsupported-form', 'text-only', 'macro-in-body', 'conflicting-attribute'],
		};
	if (!f.frameDates) {
		if (rng.chance(0.3)) return { intent: { ...intent, from: 'end', to: 'end' } };
		return { intent: { ...intent, from: rng.pick(['start', 'end']) } };
	}
	if (item.gap || rng.chance(0.6)) return { intent };
	if (isPoint(f, task) && isPoint(f, target)) return { intent };
	const { file, to } = item.range;
	const insert = rng.pick([' { onstart }', ' { onstart gaplength 2h }', ' { onend onstart }']);
	return { intent: { ...intent, from: 'end' }, prior: [{ file, from: to, to, insert }] };
}

export const linkEndsFamily: Family = {
	name: 'link-ends',
	types: ['setLinkEnds'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region(intent, f) {
		if (intent.type !== 'setLinkEnds') return [];
		const { task, target } = intent;
		const [succ, pred] = [f.byId.get(task), f.byId.get(target)];
		if (!succ || !pred) return [];
		const items = [
			...own(succ, 'depends').flatMap((s) => (s.items ?? []).filter((i) => i.target === target)),
			...own(pred, 'precedes').flatMap((s) => (s.items ?? []).filter((i) => i.target === task)),
		].map((i): Rg => i.range);
		if (intent.to !== 'end') return items;
		const last = own(pred, 'precedes').pop();
		return [
			...items,
			...own(succ, 'depends').flatMap((s) => stmtZone(f, s)),
			...(last ? [listEndZone(last)] : insertZone(f, pred, 'precedes')),
		];
	},
	expect: (sem) => structuredClone(sem),
};
