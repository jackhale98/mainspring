// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The costs of a merged plan (ADR-0030; types.ts G4). What an amount is depends on the account that holds for its
 * task, and an account is passed down from group to group: two changes in two blocks, each right alone, can
 * give a plan TaskJuggler refuses, or make one person's cost the other's income without a word. So after the
 * files are merged, the merged plan is read as a whole beside the three versions (charge-model.ts), and
 * charge-fix.ts says what no longer means what its author wrote.
 *
 * - What one result puts right is written into the merged text, still clean: both gave the same account.
 * - What none does is one `block` conflict over the innermost block that holds the difference, the task with
 *   the amount or the account of its own. It is one place and not two, since each choice there is written so that
 *   it stands whatever its groups say (`purge chargeset`), and so the group's change stays merged.
 * - A merge with conflicts of its own is checked for the choice of all of one side, and where one is about
 *   accounts for mixed ones too. When a choice would leave an account or an amount without the rest of it, the
 *   conflicts become one `text` conflict per file, from the first difference to the last, between the two
 *   plans that taking all of one side gives, each put right.
 * - When even that is not right (a macro or a scenario in the way), the choice is between the two versions as
 *   they are.
 *
 * It runs only when a side has a `chargeset` and both changed the costs or the shape of the tasks, so a plan
 * without costs pays a search for that word. Choices in several files are not tied to each other.
 */
import type { WorkspacePath } from '../../workspace/paths';
import { linesOf } from './dupes';
import { readCosts, type CostModel, type CostTask } from './charge-model';
import { settle, withEdits, type Settled, type Sides } from './charge-fix';
import { finish, treeSteps } from './file';
import { lineStarts, splitLines } from './lines';
import type { Pending, Rng } from './out';
import { resolve } from './resolve';
import {
	isUnresolved,
	type Files,
	type MergeConflict,
	type MergeContext,
	type WorkspaceMerge,
} from './types';

type Side = 'ours' | 'theirs';

const COSTS = /\bcharge(set)?\b|\baccount\b|\bbalance\b/;
const ACCOUNTS = /\bchargeset\b|\baccount\b|\bbalance\b/;
const says = (c: MergeConflict, what: RegExp): boolean =>
	[c.base, c.ours, c.theirs].some((t) => t !== null && what.test(t));
const aboutCosts = (c: MergeConflict): boolean => says(c, COSTS);
/** Every mixed choice is tried for so many conflicts about costs. */
const ALL = 3;
/** For so many, those that differ from all of one side in one conflict; more are one conflict. */
const SINGLE = 16;

/**
 * The lines that can matter for the costs of a plan: statements about them, with the lines they may go on in,
 * and the shape of the tasks.
 */
const SHAPE =
	/^.*\b(?:account|balance|charge|chargeset|purge)\b.*(?:\n.*){0,2}|^.*(?:[{}%[\]$]|,\s*$|\b(?:task|supplement|include|macro|taskprefix|accountprefix)\b).*$|^\s*,.*$/gm;
const shape = (files: Files): string =>
	[...files].map(([path, text]) => `${path}\n${(text.match(SHAPE) ?? []).join('\n')}`).join('\n');

const equal = (a: Files, b: Files): boolean =>
	a.size === b.size && [...a].every(([p, t]) => b.get(p) === t);

/** The merge with its costs put right (module comment), in steps (types.ts rule 5). */
export function* costSteps(
	merge: WorkspaceMerge,
	versions: readonly [base: Files, ours: Files, theirs: Files],
	ctx: MergeContext,
): Generator<void, WorkspaceMerge, void> {
	const [base, ours, theirs] = versions;
	const told = [...ours.values(), ...theirs.values()].some((t) => t.includes('chargeset'));
	if (!told) return merge;
	if (merge.conflicts.length === 0 && (equal(merge.files, ours) || equal(merge.files, theirs)))
		return merge;
	yield;
	// One person's costs, and another's other settings: every task keeps what it had.
	if (merge.conflicts.every((c) => c.subject.kind === 'attribute' && !aboutCosts(c))) {
		const was = shape(base);
		if (was === shape(ours) || was === shape(theirs)) return merge;
		yield;
	}
	const entry = ctx.includes.visits[0]?.file;
	if (entry === undefined) return merge;
	return yield* new Costs(versions, ctx, entry).run(merge);
}

const quiet = (r: Settled): boolean => !r.stuck && r.edits.length === 0 && r.open.length === 0;

class Costs {
	/** Files the merge does not name: ours' workspace has them, the same for every version. */
	readonly #rest = new Map<WorkspacePath, string>();
	#sides: Sides | null = null;
	readonly #models = new WeakMap<Files, CostModel>();
	constructor(
		readonly versions: readonly [Files, Files, Files],
		readonly ctx: MergeContext,
		readonly entry: WorkspacePath,
	) {
		const named = new Set(versions.flatMap((v) => [...v.keys()]));
		for (const [path, f] of ctx.files ?? [])
			if (!named.has(path)) this.#rest.set(path, f.text.toString());
	}

	*#read(files: Files): Generator<void, CostModel, void> {
		const known = this.#models.get(files);
		if (known) return known;
		const all = new Map([...this.#rest, ...files]);
		const { ctx } = this;
		const [, ours] = this.versions;
		const near = (p: WorkspacePath, text: string): string | undefined =>
			ours.get(p) === text ? undefined : ours.get(p);
		const tree = (p: WorkspacePath, text: string) => treeSteps(ctx, p, text, near(p, text));
		const model = yield* readCosts(all, this.entry, tree);
		this.#models.set(files, model);
		return model;
	}

	/** What is wrong in `files`. */
	*#check(files: Files, prefer: Side | null): Generator<void, Settled, void> {
		const model = yield* this.#read(files);
		yield;
		const all = new Map([...this.#rest, ...files]);
		let r = settle(model, this.#sides as Sides, all, prefer);
		if (!quiet(r) && !this.#sides?.[0]) {
			const [, ours, theirs] = this.#sides as Sides;
			this.#sides = [yield* this.#read(this.versions[0]), ours, theirs];
			r = settle(model, this.#sides, all, prefer);
		}
		// A file that is not merged now cannot change.
		const out = [...r.edits, ...r.open].some((x) => !files.has(x.file));
		return { ...r, stuck: r.stuck || out };
	}
	*#right(files: Files): Generator<void, boolean, void> {
		const r = yield* this.#check(files, null);
		return quiet(r);
	}

	*run(merge: WorkspaceMerge): Generator<void, WorkspaceMerge, void> {
		const [, ours, theirs] = this.versions;
		this.#sides = [null, yield* this.#read(ours), yield* this.#read(theirs)];
		const now = yield* this.#check(merge.files, null);
		if (quiet(now) && (yield* this.#choices(merge))) return merge;
		// A conflict about costs decides which accounts there are: nothing can be put right before it.
		if (!now.stuck && !quiet(now) && !merge.conflicts.some(aboutCosts)) {
			const put = yield* this.#inPlace(merge, now);
			if (put && (yield* this.#choices(put, false))) return put;
		}
		const mine = yield* this.#whole(merge, 'ours');
		const yours = yield* this.#whole(merge, 'theirs');
		if (!mine || !yours) return this.#oneConflict(merge, ours, theirs, () => false);
		const [o, t] = [chosen(merge, () => 'ours'), chosen(merge, () => 'theirs')];
		return this.#oneConflict(merge, mine, yours, (file, conflicts) => {
			const same = mine.get(file) === o?.get(file) && yours.get(file) === t?.get(file);
			return same && !conflicts.some(aboutCosts);
		});
	}

	/**
	 * Whether every choice gives a plan with its costs right (module comment). `mixed`: also those that take a
	 * side here and the other there; the conflicts of `#inPlace` do not depend on each other.
	 */
	*#choices(m: WorkspaceMerge, mixed = true): Generator<void, boolean, void> {
		const { conflicts } = m;
		if (conflicts.length === 0) return true;
		const every = conflicts.map((c) => c.id);
		const takes = [new Set<string>(), new Set(every)];
		// Amounts alone do not depend on each other.
		if (mixed && conflicts.some((c) => says(c, ACCOUNTS))) {
			const about = conflicts.filter(aboutCosts).map((c) => c.id);
			if (about.length > SINGLE) return false;
			if (about.length > ALL)
				for (const id of about)
					takes.push(new Set([id]), new Set(every.filter((other) => other !== id)));
			else
				for (let mask = 1; mask < 2 ** about.length - 1; mask++)
					takes.push(new Set(about.filter((_, i) => mask & (1 << i))));
		}
		for (const theirs of takes) {
			const files = chosen(m, (c) => (theirs.has(c.id) ? 'theirs' : 'ours'));
			if (!files || !(yield* this.#right(files))) return false;
			yield;
		}
		return true;
	}

	/** The merge with the edits of `now`, and a conflict for each task it leaves open. */
	*#inPlace(merge: WorkspaceMerge, now: Settled): Generator<void, WorkspaceMerge | null, void> {
		const mine = now.open.length > 0 ? yield* this.#check(merge.files, 'ours') : now;
		const yours = now.open.length > 0 ? yield* this.#check(merge.files, 'theirs') : now;
		if (mine.stuck || yours.stuck) return null;
		const out = new Map(withEdits(merge.files, mine.edits));
		const other = withEdits(merge.files, yours.edits);
		const conflicts: MergeConflict[] = [];
		const blocks = outermost(now.open);
		for (const [file, text] of merge.files) {
			const here = merge.conflicts.filter((c) => c.file === file);
			const edits = mine.edits.filter((e) => e.file === file);
			const both = [...edits, ...yours.edits.filter((e) => e.file === file)];
			if (here.some((c) => both.some((e) => e.from <= c.at.to && c.at.from <= e.to))) return null;
			const move = (pos: number): number =>
				edits.reduce((n, e) => (e.to <= pos ? n + e.insert.length - (e.to - e.from) : n), pos);
			const theirMove = (pos: number): number =>
				yours.edits.reduce(
					(n, e) => (e.file === file && e.to <= pos ? n + e.insert.length - (e.to - e.from) : n),
					pos,
				);
			const pending: Pending[] = [];
			let left = other.get(file) ?? '';
			for (const t of blocks.filter((x) => x.file === file).reverse()) {
				const at = linesOf(text, t.block);
				if (here.some((c) => at.from < c.at.to && c.at.from < at.to)) return null;
				// An edit at the end of a block without a body is inside it.
				const end = (m: (pos: number) => number, l: string): number =>
					t.bare && at.to === t.block.to ? m(at.to) : Math.min(m(at.to), l.length);
				const [ours, theirs] = [
					{ from: move(at.from), to: end(move, out.get(file) ?? '') },
					{ from: theirMove(at.from), to: end(theirMove, left) },
				];
				const slice = (x: string, r: Rng): string => x.slice(r.from, r.to);
				const mineText = slice(out.get(file) ?? '', ours);
				pending.unshift(this.#conflict(t, mineText, slice(left, theirs), ours));
				left = left.slice(0, theirs.from) + mineText + left.slice(theirs.to);
			}
			// Nothing but these blocks may differ between the two.
			if (left !== out.get(file)) return null;
			const kept = here.map((c) => ({
				...c,
				at: { file, from: move(c.at.from), to: move(c.at.to) },
			}));
			conflicts.push(...kept, ...finish(file, pending));
		}
		return { files: out, conflicts: inOrder(conflicts) };
	}

	#conflict(t: CostTask, ours: string, theirs: string, at: Rng): Pending {
		const [base, mine] = this.versions;
		const block = (files: Files, m: CostModel | null): Rng | null => {
			const x = m?.tasks.get(t.id);
			return x?.file === t.file ? linesOf(files.get(t.file) ?? '', x.block) : null;
		};
		const [b, o] = this.#sides as Sides;
		const was = block(base, b);
		return {
			subject: {
				kind: 'block',
				owner: { kind: 'task', id: t.id, name: nameOf(ours) },
				change: 'both-edited',
			},
			base: was && (base.get(t.file) ?? '').slice(was.from, was.to),
			...{ ours, theirs, at },
			atOurs: block(mine, o),
			atBase: was ?? { from: 0, to: 0 },
			both: false,
		};
	}

	/** The plan that taking all of one side gives, put right; null when it cannot be. */
	*#whole(merge: WorkspaceMerge, side: Side): Generator<void, Files | null, void> {
		let files = chosen(merge, () => side);
		for (let i = 0; files && i < 3; i++) {
			const r = yield* this.#check(files, side);
			if (r.stuck) return null;
			if (r.edits.length === 0) return files;
			files = withEdits(files, r.edits);
		}
		return null;
	}

	/**
	 * One `text` conflict in each file that differs between the two plans; one that only one has stays, and so
	 * does a file with conflicts about other things (`apart`).
	 */
	#oneConflict(
		merge: WorkspaceMerge,
		a: Files,
		b: Files,
		apart: (file: WorkspacePath, conflicts: readonly MergeConflict[]) => boolean,
	): WorkspaceMerge {
		const files = new Map<WorkspacePath, string>();
		const conflicts: MergeConflict[] = [];
		const [base, ours] = this.versions;
		for (const [file, text] of merge.files) {
			const here = merge.conflicts.filter((c) => c.file === file);
			const [mine, yours] = [a.get(file) ?? text, b.get(file) ?? text];
			if (apart(file, here)) {
				files.set(file, text);
				conflicts.push(...here);
				continue;
			}
			files.set(file, mine);
			if (mine === yours) continue;
			conflicts.push(...finish(file, [difference(mine, yours, base.get(file), ours.get(file))]));
		}
		return { files, conflicts: inOrder(conflicts) };
	}
}

const inOrder = (conflicts: MergeConflict[]): MergeConflict[] =>
	conflicts.sort((x, y) => (x.file < y.file ? -1 : x.file > y.file ? 1 : x.at.from - y.at.from));

/** The merged files with `take` of every conflict, or the side it offers. */
function chosen(m: WorkspaceMerge, take: (c: MergeConflict) => Side): Files | null {
	const r = resolve(
		m,
		m.conflicts.map((c) => ({ conflict: c.id, take: c.only ?? take(c) })),
	);
	return isUnresolved(r) ? null : r;
}

/** The tasks that are not in another one of them. */
const outermost = (open: readonly CostTask[]): CostTask[] =>
	open.filter((t) => {
		for (let up = t.parent; up; up = up.parent) if (open.includes(up)) return false;
		return true;
	});

const nameOf = (block: string): string | null =>
	/\btask\s+(?:[\w.]+\s+)?"((?:[^"\\]|\\.)*)"/.exec(block)?.[1] ?? null;

/** From the first line that differs to the last, as a `text` conflict. */
function difference(
	ours: string,
	theirs: string,
	base: string | undefined,
	own: string | undefined,
): Pending {
	const [o, t] = [splitLines(ours), splitLines(theirs)];
	const b = base === undefined ? null : splitLines(base);
	let head = 0;
	while (head < o.length && head < t.length && o[head] === t[head]) head++;
	let tail = 0;
	const most = Math.min(o.length, t.length) - head;
	while (tail < most && o[o.length - 1 - tail] === t[t.length - 1 - tail]) tail++;
	const region = (l: readonly string[]): Rng => {
		const at = lineStarts(l);
		return { from: at[head] ?? 0, to: at[l.length - tail] ?? 0 };
	};
	const cut = (l: readonly string[]): string => l.slice(head, l.length - tail).join('');
	// The base shows the same region when it has the lines around it.
	const around =
		!!b &&
		b.length >= head + tail &&
		b.slice(0, head).join('') === o.slice(0, head).join('') &&
		b.slice(b.length - tail).join('') === o.slice(o.length - tail).join('');
	const mine = cut(o);
	const i = mine === '' ? -1 : (own?.indexOf(mine) ?? -1);
	return {
		subject: { kind: 'text' },
		base: b && around ? cut(b) : null,
		ours: mine,
		theirs: cut(t),
		at: region(o),
		atOurs:
			own !== undefined && i >= 0 && own.indexOf(mine, i + 1) < 0
				? { from: i, to: i + mine.length }
				: null,
		atBase: b && around ? region(b) : { from: 0, to: base?.length ?? 0 },
		both: false,
	};
}
