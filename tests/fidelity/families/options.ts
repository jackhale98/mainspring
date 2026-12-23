// SPDX-License-Identifier: GPL-2.0-or-later
// setAllocation (phase-5.md 5.4): the options of one person's item in a task's own plain list. An item
// without options gets them all in one body after the person's id; one with options changes inside it.
// Who is on the task stays, which is what the model reads. A generated plan has no options, so some
// cases give the item some first (`Drawn.prior`).
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import type { Facts, ItemF, StmtF, TaskF } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Drawn, Family } from './types';
import { leafResources, own } from './util';
import '../../../src/lib/tjp/edit/allocation-options';

type Set = Extract<EditIntent, { type: 'setAllocation' }>;
const MODES = ['maxloaded', 'minloaded', 'minallocated', 'order', 'random'] as const;

const plain = (t: TaskF, person?: string): ItemF[] =>
	own(t, 'allocate')
		.filter((s: StmtF) => !s.macro)
		.flatMap((s) => s.items ?? [])
		.filter((i) => i.target !== null && (person === undefined || i.target === person));

/** The options as one line says them. */
function said(i: Set): string {
	const all = [
		...(i.alternatives.length > 0 ? [`alternative ${i.alternatives.join(', ')}`] : []),
		...(i.select ? [`select ${i.select}`] : []),
		...(i.persistent ? ['persistent'] : []),
		...(i.mandatory ? ['mandatory'] : []),
	];
	return all.length > 0 ? ` { ${all.join(' ')} }` : '';
}

const bare = (i: ItemF): boolean => i.range.to === i.at.to;

function draw(f: Facts, rng: Rng): Drawn | null {
	const people = leafResources(f);
	const on = f.tasks.filter((t) => plain(t).length > 0 && !t.stmts.some((s) => s.macro));
	if (on.length === 0 || people.length === 0) return null;
	const t = rng.pick(on);
	const item = rng.pick(plain(t));
	const resource = item.target as string;
	const others = people.filter((p) => p !== resource);
	const alternatives = others.length > 0 ? rng.sample(others, rng.int(0, 2)) : [];
	const intent: Set = {
		type: 'setAllocation',
		task: t.id,
		resource,
		alternatives,
		select: rng.chance(0.5) ? rng.pick(MODES) : null,
		persistent: rng.chance(0.4),
		mandatory: rng.chance(0.3),
	};
	if (rng.chance(0.08))
		return {
			intent: { ...intent, alternatives: [resource] },
			mustRefuse: ['invalid-value', 'macro-in-body', 'text-only', 'unsupported-form'],
		};
	if (!f.frameDates || !bare(item) || !rng.chance(0.5)) return { intent };
	const { file, to } = item.range;
	const insert = rng.pick([
		' { persistent }',
		' {\n    # a note\n    select order\n    mandatory\n  }',
	]);
	return { intent, prior: [{ file, from: to, to, insert }] };
}

export const optionsFamily: Family = {
	name: 'options',
	types: ['setAllocation'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region: (intent, f) => (c) => {
		if (intent.type !== 'setAllocation') return false;
		const t = f.byId.get(intent.task);
		return (t ? plain(t, intent.resource) : []).some(
			({ range, at, ...i }) =>
				range.file === c.file &&
				at.to <= c.from &&
				c.to <= range.to &&
				(!bare({ range, at, ...i }) || c.insert === said(intent)),
		);
	},
	expect: (sem) => structuredClone(sem),
};
