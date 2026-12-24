// SPDX-License-Identifier: GPL-2.0-or-later
// replacePerson and setResourceFlag (phase-5.md, release 6). A generated plan has no alternatives and no
// flags of people, so some cases write one first (`Drawn.prior`). A limit for the person alone goes with them,
// on the task they leave, its groups and its subtasks.
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import {
	effectiveIds,
	listEndZone,
	RES_RANK,
	stmtZone,
	type Facts,
	type ItemF,
	type Rg,
	type Sem,
	type StmtF,
	type TaskF,
} from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family, Region } from './types';
import { giveLine, leafResources, own, parentOf, sorted, subtreeOf, task } from './util';
import '../../../src/lib/tjp/edit/replace-person';
import '../../../src/lib/tjp/edit/resource-flags';

type Swap = Extract<EditIntent, { type: 'replacePerson' }>;
type SetFlag = Extract<EditIntent, { type: 'setResourceFlag' }>;

const within = (c: Change, r: Rg): boolean => c.file === r.file && r.from <= c.from && c.to <= r.to;
const cut = (f: Facts, { file, from, to }: Rg): string => (f.texts[file] ?? '').slice(from, to);

/** Every `allocate` a plan has in the open, with its task. */
const lists = (f: Facts): Array<{ t: TaskF; s: StmtF; items: readonly ItemF[] }> =>
	f.tasks.flatMap((t) =>
		t.stmts
			.filter((s) => s.key === 'allocate' && !s.macro)
			.map((s) => ({ t, s, items: s.items ?? [] })),
	);

/** The tasks whose limits for one person go with them (module comment). */
function limited(intent: Swap, f: Facts): ReadonlySet<string> {
	const out = new Set<string>();
	for (const { t, items } of lists(f)) {
		if (!items.some((i) => i.target === intent.from)) continue;
		if (effectiveIds(f, t, 'allocate').includes(intent.to)) continue;
		for (const id of subtreeOf(f.tasks, t.id)) out.add(id);
		for (let up: TaskF | null = t; up; up = parentOf(f, up)) out.add(up.id);
	}
	return out;
}

function drawSwap(f: Facts, rng: Rng): Drawn | null {
	const people = leafResources(f);
	const items = lists(f).flatMap((l) => l.items);
	const on = sorted(items.flatMap((i) => (i.target !== null ? [i.target] : [])));
	const from = on.length > 0 ? rng.pick(on) : null;
	const others = people.filter((p) => p !== from);
	if (from === null || others.length === 0) return null;
	const to = rng.pick(others);
	const intent: Swap = { type: 'replacePerson', from, to };
	if (rng.chance(0.05))
		return { intent: { ...intent, to: 'nobody_here' }, mustRefuse: ['unknown-target'] };
	const bare = items.filter((i) => i.range.to === i.at.to && i.target !== from);
	if (!f.frameDates || bare.length === 0 || !rng.chance(0.5)) return { intent };
	const { file, to: at } = rng.pick(bare).range;
	const insert = rng.pick([
		` { alternative ${from} }`,
		` {\n    alternative ${from}, ${to}\n    persistent\n  }`,
	]);
	return { intent, prior: [{ file, from: at, to: at, insert }] };
}

/** The id token alone, or a removal where the other person is on the task or beside them in the item. */
const swapRegion =
	(intent: Swap, f: Facts): Region =>
	(c) => {
		if (c.insert !== '')
			return (
				c.insert === intent.to &&
				cut(f, c) === intent.from &&
				(lists(f).some(({ s }) => within(c, s.range)) ||
					[...limited(intent, f)].some((id) =>
						own(task(f, id), 'limits').some((s) => within(c, s.range)),
					))
			);
		return lists(f).some(
			({ t, s, items }) =>
				(effectiveIds(f, t, 'allocate').includes(intent.to) &&
					stmtZone(f, s).some((z) => within(c, z))) ||
				items.some((i) => within(c, i.range) && cut(f, i.range).includes(intent.to)),
		);
	};

/** The flags declared above a person's root group. */
function declsAbove(f: Facts, r: TaskF): StmtF[] {
	let root = r;
	for (let up = f.resById.get(r.parent ?? ''); up; up = f.resById.get(up.parent ?? '')) root = up;
	return f.flagDecls.filter((d) => d.seq < root.seq);
}

function drawFlag(f: Facts, rng: Rng): Drawn | null {
	const all = f.resTree.filter((r) => !r.stmts.some((s) => s.macro));
	if (all.length === 0) return null;
	const r = rng.pick(all);
	const known = declsAbove(f, r).flatMap((d) => (d.items ?? []).map((i) => i.written));
	const flag = known.length > 0 && rng.chance(0.5) ? rng.pick(known) : 'placeholder';
	const intent: SetFlag = { type: 'setResourceFlag', resource: r.id, flag, on: true };
	if (rng.chance(0.05))
		return { intent: { ...intent, flag: '1st' }, mustRefuse: ['invalid-value', 'macro-in-body'] };
	if (known.length === 0 || !f.frameDates || own(r, 'flags').length > 0) return { intent };
	const there = rng.pick(known);
	const given = giveLine(f, r.body, `flags ${there}`);
	if (!given || !rng.chance(0.6)) return { intent };
	const off = { ...intent, flag: there, on: false };
	return { intent: rng.chance(0.6) ? off : intent, prior: [given.change] };
}

/** Above every statement the order knows and every member; a person without a body gets one. */
function firstLine(f: Facts, r: TaskF): Rg[] {
	const { body, block } = r;
	const text = f.texts[block.file] ?? '';
	if (!body) {
		const end = text.indexOf('\n', block.to);
		return [{ file: block.file, from: block.to, to: end < 0 ? text.length : end + 1 }];
	}
	const next = body.elems.find(
		(e) => e.kind === 'block' || (e.key !== null && RES_RANK[e.key] !== undefined),
	);
	return [{ file: body.file, from: body.open, to: next?.start ?? body.close }];
}

function flagRegion({ resource, flag, on }: SetFlag, f: Facts): Rg[] {
	const r = f.resById.get(resource);
	if (!r) return [];
	const mine = own(r, 'flags');
	if (!on) return mine.flatMap((s) => stmtZone(f, s));
	const last = mine[mine.length - 1];
	const place = last ? [listEndZone(last)] : firstLine(f, r);
	const decls = declsAbove(f, r);
	if (decls.some((d) => d.items?.some((i) => i.written === flag))) return place;
	const list = decls[decls.length - 1];
	if (list) return [...place, listEndZone(list)];
	const first = f.resTree.reduce((a, b) => (b.seq < a.seq ? b : a));
	const { file } = first.block;
	const above = (f.topElems[file] ?? []).filter((e) => e.to <= first.start);
	return [...place, { file, from: above[above.length - 1]?.to ?? 0, to: first.start }];
}

export const peopleFamily: Family = {
	name: 'people',
	types: ['replacePerson', 'setResourceFlag'],
	draw: (type, f, _sem, rng, aim) =>
		aim ? null : type === 'replacePerson' ? drawSwap(f, rng) : drawFlag(f, rng),
	region: (intent, f) =>
		intent.type === 'replacePerson'
			? swapRegion(intent, f)
			: intent.type === 'setResourceFlag'
				? flagRegion(intent, f)
				: [],
	expect(sem, f, intent): Sem {
		const out = structuredClone(sem);
		if (intent.type === 'replacePerson') {
			const limits = limited(intent, f);
			const alone = new RegExp(`(\\bresources\\s+)${intent.from}(?=\\s*\\})`, 'g');
			for (const t of out.tasks) {
				t.allocate = sorted(t.allocate.map((r) => (r === intent.from ? intent.to : r)));
				const was = limits.has(t.id) ? t.attrs['limits'] : undefined;
				if (was) t.attrs['limits'] = was.map((v) => v.replace(alone, `$1${intent.to}`));
			}
		}
		if (intent.type === 'setResourceFlag') {
			const { resource, flag, on } = intent;
			for (const r of out.resources)
				if (r.id === resource)
					r.flags = on ? sorted([...r.flags, flag]) : r.flags.filter((x) => x !== flag);
			if (on) out.flags = sorted([...out.flags, flag]);
		}
		return out;
	},
};
