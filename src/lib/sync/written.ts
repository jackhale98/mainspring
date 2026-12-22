// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the plan's text says about each task and person, for the generated commit message (user,
 * 2026-12-22: a new "40 % complete" was not mentioned). The schedule alone does not tell: progress, a
 * note, a priority or a person's time off can change with every date staying where it was.
 *
 * - `writtenFacts` keeps, per task and person, the statements of each attribute as written (spaces
 *   made even), with a task's links under `links`. The files are those of the same snapshot as the
 *   index. An allocation is left out: the summary has the people the engine booked.
 * - `taskClauses` and `personClauses` name the differences: progress and size with their values, the
 *   rest by name in one clause.
 */
import type { SourceRange, SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { syncStrings } from '../strings-sync';

const M = syncStrings.message;

/** Per attribute keyword, its statements as written, in reading order. */
export type Written = Readonly<Record<string, string>>;

/** Said by `links`, and by the people the engine booked. */
const ELSEWHERE: ReadonlySet<string> = new Set(['depends', 'precedes', 'allocate']);
const SIZES = ['effort', 'length', 'duration'] as const;

interface Site {
	readonly keyword: string;
	readonly statement: SourceRange;
}

export function writtenFacts(
	index: SymbolIndex,
	files: WorkspaceSnapshot['files'],
): { readonly tasks: Map<string, Written>; readonly people: Map<string, Written> } {
	const read = (at: SourceRange): string =>
		(files.get(at.file)?.text.sliceString(at.from, at.to) ?? '').replace(/\s+/g, ' ').trim();
	const collect = (sites: readonly Site[]): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const s of sites) {
			const t = read(s.statement);
			out[s.keyword] = Object.hasOwn(out, s.keyword) ? `${out[s.keyword]!}\n${t}` : t;
		}
		return out;
	};
	const tasks = new Map<string, Written>();
	const links = new Map<string, string[]>();
	for (const d of index.dependencies) {
		if (d.succ === null) continue;
		const list = links.get(d.succ) ?? [];
		list.push(`${d.pred ?? d.written} ${read(d.item)}`);
		links.set(d.succ, list);
	}
	for (const [id, t] of index.tasks) {
		const own = collect(t.attrs.filter((a) => !ELSEWHERE.has(a.keyword)));
		const to = links.get(id);
		tasks.set(id, to ? { ...own, links: to.sort().join('\n') } : own);
	}
	const people = new Map<string, Written>();
	for (const [id, r] of index.resources) people.set(id, collect(r.attrs));
	return { tasks, people };
}

/** The one plain value after the keyword, or null (none, several, a scenario's, a macro). */
function plain(w: Written, keyword: string): string | null {
	return new RegExp(`^${keyword} ([\\w.]+)$`).exec(w[keyword] ?? '')?.[1] ?? null;
}

function changed(a: Written, b: Written): string[] {
	const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
	return [...keys].filter((k) => a[k] !== b[k]).sort();
}

export function taskClauses(name: string, before: Written, after: Written): string[] {
	const out: string[] = [];
	const rest: string[] = [];
	const diff = new Set(changed(before, after));
	for (const k of diff) {
		if (k === 'complete') {
			const to = plain(after, k);
			if (to !== null) out.push(M.progress(name, to));
			else if (after[k] === undefined) out.push(M.noProgress(name));
			else rest.push(M.attribute.complete);
		} else if ((SIZES as readonly string[]).includes(k)) {
			const [from, to] = [plain(before, k), plain(after, k)];
			if (to !== null) out.push(M.size(k, name, from, to));
			// The other size of a pair ("effort 3d" to "length 3d") is said by the new one.
			else if (after[k] !== undefined || !SIZES.some((s) => s !== k && diff.has(s))) rest.push(k);
		} else {
			rest.push(
				Object.hasOwn(M.attribute, k) ? M.attribute[k as keyof typeof M.attribute] : M.other,
			);
		}
	}
	if (rest.length > 0) out.push(M.change([...new Set(rest)], `'${name}'`));
	return out;
}

export function personClauses(name: string, before: Written, after: Written): string[] {
	const what = changed(before, after).map((k) =>
		k === 'leaves' || k === 'vacation' ? M.timeOff : k === 'limits' ? M.limits : M.other,
	);
	return what.length === 0 ? [] : [M.change([...new Set(what)], name)];
}
