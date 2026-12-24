// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Undo in a plan that others change too (phase-5.md, "Undo in a shared plan"): Undo and Redo take back
 * and bring back this person's own edits only, as in other shared editors. What a colleague changed is no
 * step, and every step made before it is moved to where its text is now.
 *
 * - **How.** Let `r` be the colleague's change, on the text after the newest step. The step's inverse is
 *   mapped through `r`, and `r` through the step's inverse, which gives the colleague's change on the text
 *   before the step; so it goes down the stack, and up the redo stack with the steps' own changes.
 * - **A step that touches what the colleague changed is dropped,** with all its files: undoing it would put
 *   an old value over theirs, or half of a moved task back. Its change then stays in the text for good, so
 *   for the steps below it counts as part of the colleague's change. On the redo stack it ends the stack:
 *   what follows was made on its text.
 * - **Touching** is by words, not letters: "15d" to "25d" here and "25d" to "26d" there touch, though the
 *   digits differ, or an undo would write "16d", which nobody chose. Lines side by side do not touch.
 * - The colleague's change is found from the two texts, line by line and within a changed line: the sync
 *   applies one span over everything that changed, which would touch every step in between.
 * - A step that does not start or end at the version the step beside it left (a change went past the
 *   history) ends its stack too. Change sets of different texts must never be mapped: at best that is wrong
 *   text, and CodeMirror's `map` can loop for good on lengths that do not match.
 * - It is a change of text, as every undo is: a task added here and since then used by a colleague
 *   elsewhere can still be undone. The schedule then says what is missing, and Redo brings it back.
 */
import type { ChangeSet, Text } from '@codemirror/state';
import { changeSetOf } from '../tjp/document';
import { large } from '../tjp/merge/hunks';
import { lineStarts, splitLines } from '../tjp/merge/lines';
import type { WorkspaceHistory } from './history';
import { inverseOf, type Rec, type Step } from './history-steps';
import type { WorkspacePath } from './paths';
import type { WorkspaceSnapshot } from './workspace';

interface Span {
	readonly from: number;
	readonly to: number;
	readonly insert: string;
}

/** `[from, to)` of `a` against `insert`, without what both begin and end with. */
function trimmed(a: string, from: number, to: number, insert: string): Span {
	let s = 0;
	const max = Math.min(to - from, insert.length);
	while (s < max && a[from + s] === insert[s]) s++;
	let e = 0;
	while (e < max - s && a[to - 1 - e] === insert[insert.length - 1 - e]) e++;
	return { from: from + s, to: to - e, insert: insert.slice(s, insert.length - e) };
}

/** What changed from `a` to `b`: by lines, and within a line that was changed. */
export function smallChanges(a: string, b: string): ChangeSet {
	const o = splitLines(a);
	const x = splitLines(b);
	const at = lineStarts(o);
	const spans: Span[] = [];
	for (const h of large(o, x, [0, o.length, 0, x.length], true)) {
		const pairs = h.oE - h.oS === h.xE - h.xS;
		// As many lines as before: each new line replaces the one at its place.
		for (let i = h.oS; pairs && i < h.oE; i++) {
			spans.push(trimmed(a, at[i]!, at[i + 1]!, x[h.xS + i - h.oS]!));
		}
		if (!pairs) spans.push(trimmed(a, at[h.oS]!, at[h.oE]!, x.slice(h.xS, h.xE).join('')));
	}
	return changeSetOf(spans, a.length);
}

const solid = (c: string | undefined): boolean => c !== undefined && c !== '' && /\S/.test(c);

/** The changed ranges of `cs`, grown to whole words where the change begins or ends inside one. */
function words(cs: ChangeSet, doc: Text): Array<readonly [number, number]> {
	const out: Array<readonly [number, number]> = [];
	cs.iterChanges((from, to, _fromB, _toB, inserted) => {
		const head = solid(doc.sliceString(from, Math.min(to, from + 1)));
		const tail = solid(doc.sliceString(Math.max(from, to - 1), to));
		let [a, b] = [from, to];
		if (head || solid(inserted.sliceString(0, 1))) {
			const line = doc.lineAt(from);
			while (a > line.from && solid(line.text[a - 1 - line.from])) a--;
		}
		if (tail || solid(inserted.sliceString(Math.max(0, inserted.length - 1)))) {
			const line = doc.lineAt(to);
			while (b < line.to && solid(line.text[b - line.from])) b++;
		}
		out.push([a, b]);
	});
	return out;
}

/** Whether two changes of `doc` meet (module comment). */
function touches(x: ChangeSet, y: ChangeSet, doc: Text): boolean {
	const others = words(y, doc);
	return words(x, doc).some(([a, b]) => others.some(([c, d]) => a < d && c < b));
}

interface Now {
	readonly text: Text;
	readonly version: number;
}

/** The files as the walk has them: the colleague's change on the old text, and the new text. */
class Walk {
	readonly theirs: Map<WorkspacePath, ChangeSet>;
	readonly #now = new Map<WorkspacePath, Now>();
	/** The version of each file the next step has to begin at, as the old steps name it. */
	readonly #at = new Map<WorkspacePath, number>();
	constructor(
		theirs: ReadonlyMap<WorkspacePath, ChangeSet>,
		before: WorkspaceSnapshot,
		readonly after: WorkspaceSnapshot,
	) {
		this.theirs = new Map(theirs);
		for (const [path, f] of after.files)
			this.#at.set(path, (theirs.has(path) ? before.files.get(path) : f)?.version ?? NaN);
	}
	/** Goes over the step from one of its ends to the other; false when it does not fit. */
	over(steps: readonly Step[], from: 'before' | 'after', to: 'before' | 'after'): boolean {
		if (steps.some((s) => this.#at.get(s.path) !== s[from])) return false;
		for (const s of steps) this.#at.set(s.path, s[to]);
		return true;
	}
	now(path: WorkspacePath): Now {
		const f = this.#now.get(path) ?? this.after.files.get(path);
		if (!f) throw new Error(`no file ${path}`);
		return f;
	}
	/** Where a step begins that their change does not reach: a dropped step below may bring it in. */
	passed(path: WorkspacePath, now: Now): void {
		this.#now.set(path, now);
	}
	went(path: WorkspacePath, theirs: ChangeSet, now: Now): void {
		this.theirs.set(path, theirs);
		this.#now.set(path, now);
	}
}

const moved = (r: Rec, steps: Step[], select: Rec['select']): Rec => ({
	...r,
	steps,
	targets: null,
	select,
	open: false,
});

function undoSteps(done: readonly Rec[], w: Walk, next: () => number): Rec[] {
	const out: Rec[] = [];
	for (const r of [...done].reverse()) {
		if (!w.over(r.steps, 'after', 'before')) break;
		const hit = r.steps.some((s) => {
			const t = w.theirs.get(s.path);
			return t && touches(inverseOf(s), t, s.changes.apply(s.startDoc));
		});
		if (hit) {
			for (const s of r.steps) {
				const t = w.theirs.get(s.path);
				w.theirs.set(s.path, t ? s.changes.compose(t) : s.changes);
			}
			continue;
		}
		const at = r.select && w.theirs.get(r.select.file);
		const select =
			r.select && at
				? { ...r.select, from: at.mapPos(r.select.from, 1), to: at.mapPos(r.select.to, -1) }
				: r.select;
		const steps = r.steps.map((s): Step => {
			const t = w.theirs.get(s.path);
			if (!t) {
				w.passed(s.path, { text: s.startDoc, version: s.before });
				return s;
			}
			const now = w.now(s.path);
			const inverse = inverseOf(s).map(t);
			const startDoc = inverse.apply(now.text);
			const before = next();
			const below = t.map(inverseOf(s), true);
			w.went(s.path, below, { text: startDoc, version: before });
			return {
				path: s.path,
				changes: inverse.invert(now.text),
				inverse,
				startDoc,
				before,
				after: now.version,
				selBefore: s.selBefore.map(below),
				selAfter: s.selAfter.map(t),
			};
		});
		out.push(moved(r, steps, select));
	}
	return out.reverse();
}

function redoSteps(undone: readonly Rec[], w: Walk, next: () => number): Rec[] {
	const out: Rec[] = [];
	for (const r of [...undone].reverse()) {
		if (!w.over(r.steps, 'before', 'after')) break;
		const hit = r.steps.some((s) => {
			const t = w.theirs.get(s.path);
			return t && touches(s.changes, t, s.startDoc);
		});
		if (hit) break;
		let { select } = r;
		const steps = r.steps.map((s): Step => {
			const t = w.theirs.get(s.path);
			if (!t) return s;
			const now = w.now(s.path);
			const changes = s.changes.map(t);
			const after = next();
			const above = t.map(s.changes, true);
			w.went(s.path, above, { text: changes.apply(now.text), version: after });
			if (select?.file === s.path) {
				select = { ...select, from: above.mapPos(select.from, 1), to: above.mapPos(select.to, -1) };
			}
			return {
				path: s.path,
				changes,
				inverse: changes.invert(now.text),
				startDoc: now.text,
				before: now.version,
				after,
				selBefore: s.selBefore.map(t),
				selAfter: s.selAfter.map(above),
			};
		});
		out.push(moved(r, steps, select));
	}
	return out.reverse();
}

/**
 * Fits the history to a change of somebody else, which took the workspace from `before` to `after` and
 * was applied past the history (`addToHistory` false). Call it right after, before any other change.
 */
export function othersChanged(
	history: WorkspaceHistory,
	before: WorkspaceSnapshot,
	after: WorkspaceSnapshot,
): void {
	const theirs = new Map<WorkspacePath, ChangeSet>();
	for (const [path, f] of after.files) {
		const was = before.files.get(path);
		if (!was || was.text === f.text || was.text.eq(f.text)) continue;
		theirs.set(path, smallChanges(was.text.toString(), f.text.toString()));
	}
	if (theirs.size === 0) return;
	history.replace((done, undone, next) => {
		try {
			return [
				undoSteps(done, new Walk(theirs, before, after), next),
				redoSteps(undone, new Walk(theirs, before, after), next),
			];
		} catch {
			// The text is theirs already and the sync must go on: better no Undo than a wrong one.
			return [[], []];
		}
	});
}
