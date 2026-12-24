// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Which cost statements of a merged text do not mean what their author's version means, and the edits that put
 * them right (charges.ts). A task counts here when it has a cost statement of its own.
 *
 * **Wrong** is: an amount without an account; two accounts below one top-level account; an account that is not
 * there, is for people, or has accounts below it (unless ours or theirs has the same fault in that task); and
 * an amount, or an account of its own, that counts below other top-level accounts than in the versions which
 * hold that very statement.
 *
 * **Put right** by the accounts of the three-way merge of what holds for the task in each version, when that
 * is one result and right: the task's own lines are left out when its group gives the same, and stand behind
 * `purge chargeset` when it gives another. Else the task is `open`, or, when a side is preferred, gets what holds
 * for it in that version (its accounts and its amount). An account that has got accounts below it, or is gone, is
 * replaced by the first usable one below the same top; with none, the task's cost statements go.
 */
import { HIDDEN, idsIn, type Account, type CostModel, type CostTask } from './charge-model';
import type { WorkspacePath } from '../../workspace/paths';
import type { Rng } from './out';
import type { Files } from './types';

export interface TextEdit extends Rng {
	readonly file: WorkspacePath;
	readonly insert: string;
}

export interface Settled {
	readonly edits: readonly TextEdit[];
	/** Tasks no rule decides. */
	readonly open: readonly CostTask[];
	/** Something wrong these edits cannot put right: a macro or a scenario in it, or a fault of the accounts. */
	readonly stuck: boolean;
}

/** The base is asked for only when something is wrong; without it nothing is put right. */
export type Sides = readonly [base: CostModel | null, ours: CostModel, theirs: CostModel];

const last = (id: string): string => id.slice(id.lastIndexOf('.') + 1);
const lastIds = new WeakMap<CostModel, Map<string, CostTask | null>>();

/** The same task in another version: by its id, or by the end of it when it moved. */
function find(m: CostModel, t: CostTask, from: CostModel): CostTask | undefined {
	const same = m.tasks.get(t.id);
	if (same) return same;
	let ends = lastIds.get(m);
	if (!ends) {
		ends = new Map();
		for (const x of m.tasks.values()) ends.set(last(x.id), ends.has(last(x.id)) ? null : x);
		lastIds.set(m, ends);
	}
	const moved = ends.get(last(t.id));
	return moved && !from.tasks.has(moved.id) ? moved : undefined;
}

const said = (t: CostTask | undefined, charge: boolean): string =>
	(t?.own ?? [])
		.filter((s) => (s.what === 'charge') === charge)
		.map((s) => s.text)
		.join('\n');

/** The top-level accounts sets count below, sorted. */
function topsOf(sets: readonly string[], m: CostModel): string {
	const tops = sets.flatMap((s) =>
		s.startsWith(HIDDEN) ? [s] : idsIn(s).map((id) => m.accounts.get(id)?.top ?? `!${id}`),
	);
	return [...new Set(tops)].sort().join(' ');
}

/** What TaskJuggler refuses about a task with these sets (module comment). */
function faults(sets: readonly string[], charged: boolean, m: CostModel): string[] {
	const out: string[] = [];
	if (charged && sets.length === 0) out.push('none');
	const tops = sets.map((s) => topsOf([s], m));
	if (new Set(tops).size < tops.length) out.push('double');
	for (const id of sets.flatMap(idsIn)) {
		const a = m.accounts.get(id);
		if (!a || a.group || a.people) out.push(`account ${id}`);
	}
	return out;
}

const usable = (m: CostModel, top: string): Account | undefined =>
	[...m.accounts.values()].find((a) => a.top === top && !a.group && !a.people);

/** The set as the merged accounts can hold it (module comment), or null. */
function fitted(set: string, from: CostModel, m: CostModel): string | null {
	if (set.startsWith(HIDDEN)) return null;
	let gone = false;
	const out = set.replace(/[A-Za-z_]\w*/g, (id) => {
		const a = m.accounts.get(id);
		if (a && !a.group && !a.people) return id;
		const below = (up: string): Account | undefined => {
			const kids = [...m.accounts.values()].filter((x) => x.parent === up && !x.people);
			return kids.find((x) => !x.group) ?? kids.map((x) => below(x.id)).find((x) => x);
		};
		const to = (a && below(id)) ?? usable(m, a?.top ?? from.accounts.get(id)?.top ?? '');
		gone ||= !to;
		return to?.id ?? id;
	});
	return gone ? null : out;
}

/** `balance` names accounts that are there, and none is declared twice, as far as the sides are right. */
function accountsRight(m: CostModel, [, o, t]: Sides): boolean {
	const lost = (x: CostModel): boolean => x.balance.some((id) => !x.accounts.has(id));
	return (
		(!lost(m) || lost(o) || lost(t)) && m.twice.length <= Math.max(o.twice.length, t.twice.length)
	);
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.join('\n') === b.join('\n');

export function settle(
	m: CostModel,
	sides: Sides,
	files: Files,
	prefer: 'ours' | 'theirs' | null = null,
): Settled {
	const [base, ...versions] = sides;
	const edits: TextEdit[] = [];
	const open: CostTask[] = [];
	const done = new Map<CostTask, readonly string[]>();
	let stuck = !accountsRight(m, sides);
	for (const t of m.list) {
		// The accounts of a group put right hold for what is in it.
		const up = t.parent ? done.get(t.parent) : undefined;
		const above = up ?? t.above;
		const sets = up ? applied(up, t) : t.sets;
		if (up) done.set(t, sets);
		if (t.own.length === 0) continue;
		const them = versions.map((v) => find(v, t, m));
		const charge = said(t, true);
		const account = said(t, false);
		const right = (s: readonly string[]): boolean => {
			const excused = them.flatMap((x, i) =>
				x ? faults(x.sets, said(x, true) !== '', versions[i] as CostModel) : [],
			);
			if (faults(s, charge !== '', m).some((f) => !excused.includes(f))) return false;
			// In a version that holds the same amount (or the same account), it counts below the same top.
			const kept = (text: string, isCharge: boolean): boolean => {
				if (text === '') return true;
				const having = them.flatMap((x, i) =>
					x && said(x, isCharge) === text ? [[x, versions[i] as CostModel] as const] : [],
				);
				return (
					having.length === 0 ||
					having.some(
						([x, v]) =>
							topsOf(s, m) === topsOf(x.sets, v) ||
							// The top-level account has another id now.
							(topsOf(x.sets, v)
								.split(' ')
								.some((id) => !m.accounts.has(id)) &&
								topsOf(s, m) === topsOf(x.sets, m)),
					)
				);
			};
			return kept(charge, true) && kept(account, false);
		};
		if (right(sets)) continue;
		const [o, h] = them;
		const [so, sh, sb] = [
			o?.sets ?? h?.sets ?? [],
			h?.sets ?? o?.sets ?? [],
			base && find(base, t, m)?.sets,
		];
		const merged = same(so, sh) ? so : sb && same(so, sb) ? sh : sb && same(sh, sb) ? so : null;
		let want: readonly string[] | null = merged && right(merged) ? merged : null;
		let charges: string | null = null;
		if (!want) {
			if (!prefer) {
				open.push(t);
				continue;
			}
			const i = (prefer === 'ours' && o) || !h ? 0 : 1;
			const from = them[i];
			if (!from) {
				stuck = true;
				continue;
			}
			const fit = from.sets.map((s) => fitted(s, versions[i] as CostModel, m));
			want = fit.flatMap((s) => s ?? []);
			charges = want.length < fit.length || want.length === 0 ? '' : said(from, true);
			if (charges === '' && want.length < fit.length) want = [];
		}
		const made = rewritten(t, above, want, charges ?? charge, files);
		if (!made) stuck = true;
		else edits.push(...made);
		done.set(t, want);
	}
	return { edits, open, stuck };
}

/** The sets after a task's own statements, for other sets from above. */
const applied = (above: readonly string[], t: CostTask): readonly string[] =>
	t.own.reduce<readonly string[]>(
		(s, x) =>
			x.what === 'purge'
				? []
				: x.what === 'set'
					? [...s, x.text]
					: x.what === 'hidden'
						? [...s, HIDDEN + x.text]
						: s,
		above,
	);

/** The edits that make a task's own cost statements say `sets` and `charges`; null where they cannot. */
function rewritten(
	t: CostTask,
	above: readonly string[],
	sets: readonly string[],
	charges: string,
	files: Files,
): TextEdit[] | null {
	if (t.own.some((s) => s.what === 'hidden')) return null;
	const lines = same(above, sets)
		? []
		: [...(above.length > 0 ? ['purge chargeset'] : []), ...sets.map((s) => `chargeset ${s}`)];
	const keep = said(t, true) === charges;
	if (!keep && charges !== '') lines.push(...charges.split('\n'));
	const gone = t.own.filter((s) => s.what !== 'charge' || !keep);
	const text = (file: WorkspacePath): string => files.get(file) ?? '';
	const [first] = gone;
	const edits: TextEdit[] = [];
	// The new lines take the place of the first statement that goes; that of an amount alone may stand behind
	// one that stays.
	const swap = first && lines.length > 0 && !(keep && firstCharge(t, first.at.from)) ? first : null;
	for (const s of gone) {
		if (s !== swap) edits.push(cut(text(s.file), s.file, s.at));
		else {
			const sep = separator(text(s.file), s.at.from);
			edits.push({ file: s.file, ...s.at, insert: lines.join(sep) });
		}
	}
	if (swap || lines.length === 0) return edits;
	const all = text(t.file);
	const start = all.lastIndexOf('\n', t.block.from - 1) + 1;
	const outer = /^[ \t]*/.exec(all.slice(start))?.[0] ?? '';
	const unit = /\n\t/.test(all) ? '\t' : '  ';
	const eol = /\r\n/.test(all) ? '\r\n' : '\n';
	const inner = eol + outer + unit;
	const place = (pos: number, insert: string): TextEdit[] => [
		...edits,
		{ file: t.file, from: pos, to: pos, insert },
	];
	if (t.bare) return place(t.start, ` {${inner}${lines.join(inner)}${eol}${outer}}`);
	const nl = all.indexOf('\n', t.start);
	const rest = all.slice(t.start, nl < 0 ? all.length : nl).trimEnd();
	return /^\s*(#.*)?$/.test(rest)
		? place(t.start + rest.length, inner + lines.join(inner))
		: place(t.start, ` ${lines.join(' ')}`);
}

const firstCharge = (t: CostTask, before: number): boolean =>
	t.own.some((s) => s.what === 'charge' && s.at.from < before);

/** What goes between statements like the one at `pos`: a line break with its indentation, or a blank. */
function separator(text: string, pos: number): string {
	const line = text.slice(text.lastIndexOf('\n', pos - 1) + 1, pos);
	return line.trim() === '' ? (/\r\n/.test(text) ? '\r\n' : '\n') + line : ' ';
}

/** Takes a statement out, with its line when nothing else is on it. */
function cut(text: string, file: WorkspacePath, at: Rng): TextEdit {
	const from = text.lastIndexOf('\n', at.from - 1) + 1;
	const nl = text.indexOf('\n', at.to);
	const to = nl < 0 ? text.length : nl + 1;
	if (text.slice(from, at.from).trim() === '' && text.slice(at.to, to).trim() === '')
		return { file, from, to, insert: '' };
	return { file, from: at.from, to: at.to + (text[at.to] === ' ' ? 1 : 0), insert: '' };
}

/** The files with `edits` made; edits do not overlap. */
export function withEdits(files: Files, edits: readonly TextEdit[]): Files {
	const out = new Map(files);
	for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
		const text = out.get(e.file) ?? '';
		out.set(e.file, text.slice(0, e.from) + e.insert + text.slice(e.to));
	}
	return out;
}
