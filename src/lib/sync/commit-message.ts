// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The schedule summary and the generated commit message (phase-4.md 6.5; sync/types.ts
 * `SummarizeFn`, `CommitMessageFn`). Pure and deterministic: the same two summaries and files give
 * the same message on every device (dates in `en-GB` with `Intl`, in the plan's zone).
 *
 * - **The summary** comes from the checked run's result (ids, names, parents, dates in the
 *   first active scenario, the people booked, booked minutes per person, the finish, the zone), and
 *   what the text says about each task and person from the index and files of that same snapshot
 *   (written.ts, ADR-0018).
 * - **The subject** names what changed in the schedule, in a short human sentence: tasks added
 *   and removed (the outermost one of a subtree), tasks moved (a leaf task's start, else its end,
 *   compared as instants since the start may move), people added to or removed from a task, tasks
 *   renamed, progress, sizes and the other settings, and people added, removed or changed. Baselines and
 *   scenarios come before all of these.
 *   The first three clauses, then "and N more changes": "Move 'Build' 2 days later; add Ana to
 *   'Test'". With nothing to name, or no `before`, it names the files ("Edit plan.tjp").
 * - **The body** lists every clause with its dates, the finish before and after (only with a
 *   `before` that has one), the people whose booked time changed, and the files.
 */
import type { Minutes, ScheduleResult } from '../../engine/protocol';
import { parseBaselines } from '../baselines/file';
import { isBaselinesPath } from '../baselines/path';
import { finishMinutes, finishScenario } from '../schedule/finish';
import { syncStrings } from '../strings-sync';
import type { SymbolIndex } from '../tjp/index';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { personClauses, taskClauses, writtenFacts } from './written';
import type { WorkspacePath } from '../storage/types';
import type { CommitMessageFn, ScheduleSummary, SummarizeFn, TaskSummary } from './types';

const M = syncStrings.message;
const MINUTE_MS = 60_000;
const SUBJECT_CLAUSES = 3;

export const summarize: SummarizeFn = (
	r: ScheduleResult,
	index: SymbolIndex,
	files: WorkspaceSnapshot['files'],
): ScheduleSummary => {
	const written = writtenFacts(index, files);
	const scenario = finishScenario(r);
	const tasks = new Map<string, TaskSummary>();
	for (const t of r.tasks) {
		const s = scenario === null ? undefined : t.scenarios[scenario];
		tasks.set(t.id, {
			name: t.name,
			parent: t.parent,
			start: s?.start ?? null,
			end: s?.end ?? null,
			allocated: s ? [...s.allocated] : [],
			written: written.tasks.get(t.id) ?? {},
		});
	}
	const booked = new Map<string, number>();
	for (const b of r.bookings) {
		if (b.scenario !== scenario) continue;
		let n = booked.get(b.resource) ?? 0;
		for (const [from, to] of b.intervals) n += to - from;
		booked.set(b.resource, n);
	}
	const names = new Map<string, string>();
	for (const p of r.resources) names.set(p.id, p.name);
	const versions = new Map<string, string>();
	// TaskJuggler's own, which the first what-if declares.
	if (index.scenarios.length === 0) versions.set('scenario:plan', 'Plan');
	for (const s of index.scenarios) versions.set(`scenario:${s.id}`, s.name ?? s.id);
	for (const [path, f] of files) {
		if (!isBaselinesPath(path)) continue;
		for (const b of parseBaselines(f.text.toString())) versions.set(`baseline:${b.id}`, b.name);
	}
	return {
		finish: finishMinutes(r, scenario),
		start: r.project?.start ?? '',
		zone: r.project?.timezone ?? null,
		tasks,
		booked,
		names,
		people: written.people,
		versions,
	};
};

/** The instant of `minutes` in a summary, ms since the epoch; null without a start. */
function instant(s: ScheduleSummary, minutes: Minutes | null): number | null {
	const start = Date.parse(s.start);
	return minutes === null || Number.isNaN(start) ? null : start + minutes * MINUTE_MS;
}

function formatter(zone: string | null, year: boolean): Intl.DateTimeFormat {
	const o: Intl.DateTimeFormatOptions = {
		day: 'numeric',
		month: 'short',
		...(year ? { year: 'numeric' } : {}),
	};
	try {
		return new Intl.DateTimeFormat('en-GB', { ...o, timeZone: zone ?? 'UTC' });
	} catch {
		// A zone this browser does not know: UTC, as the plan's display does.
		return new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' });
	}
}

/** "12 Mar -> 19 Mar 2027": the year only on the second date, or on both when they differ. */
function span(zone: string | null, a: number, b: number): string {
	return M.dates(...spanParts(zone, a, b));
}

/** The two dates of `span`, apart (the finish line words them itself). */
function spanParts(zone: string | null, a: number, b: number): [string, string] {
	const y = formatter(zone, true);
	const differ = y.format(a).slice(-4) !== y.format(b).slice(-4);
	return [formatter(zone, differ).format(a), y.format(b)];
}

/** A calendar distance in words: days, else hours, else minutes. */
function distance(ms: number): string {
	const min = Math.round(Math.abs(ms) / MINUTE_MS);
	if (min >= 1440) return M.days(Math.round(min / 1440));
	if (min >= 60) return M.hours(Math.round(min / 60));
	return M.minutes(min);
}

interface Clause {
	readonly text: string;
	/** The body line's dates, if any. */
	readonly detail: string | null;
}

/** Whether `id`'s parent chain holds a task of `set` (only the outermost of a subtree is named). */
function underOne(tasks: ScheduleSummary['tasks'], id: string, set: ReadonlySet<string>): boolean {
	for (let p = tasks.get(id)?.parent ?? null; p !== null; p = tasks.get(p)?.parent ?? null) {
		if (set.has(p)) return true;
	}
	return false;
}

/** The baselines and scenarios set, deleted and renamed. */
function versionClauses(
	before: ScheduleSummary['versions'],
	after: ScheduleSummary['versions'],
): Clause[] {
	const out: Clause[] = [];
	if (!before || !after) return out;
	const say = (text: string): unknown => out.push({ text, detail: null });
	const baseline = (key: string): boolean => key.startsWith('baseline:');
	for (const [key, name] of after) {
		const was = before.get(key);
		if (was === undefined) say(baseline(key) ? M.setBaseline(name) : M.addScenario(name));
		else if (was !== name) say(M.rename(was, name));
	}
	for (const [key, name] of before)
		if (!after.has(key)) say(baseline(key) ? M.deleteBaseline(name) : M.deleteScenario(name));
	return out;
}

function clausesOf(before: ScheduleSummary, after: ScheduleSummary): Clause[] {
	const out: Clause[] = versionClauses(before.versions, after.versions);
	const added = new Set([...after.tasks.keys()].filter((id) => !before.tasks.has(id)));
	const removed = new Set([...before.tasks.keys()].filter((id) => !after.tasks.has(id)));
	for (const id of added) {
		if (!underOne(after.tasks, id, added))
			out.push({ text: M.add(after.tasks.get(id)!.name), detail: null });
	}
	for (const id of removed) {
		if (!underOne(before.tasks, id, removed)) {
			out.push({ text: M.remove(before.tasks.get(id)!.name), detail: null });
		}
	}
	const parents = new Set<string>();
	for (const t of after.tasks.values()) if (t.parent !== null) parents.add(t.parent);
	const name = (s: ScheduleSummary, p: string) => s.names.get(p) ?? p;
	for (const [id, t] of after.tasks) {
		const b = before.tasks.get(id);
		if (!b) continue;
		if (!parents.has(id)) {
			const [s0, s1] = [instant(before, b.start), instant(after, t.start)];
			const [e0, e1] = [instant(before, b.end), instant(after, t.end)];
			if (s0 !== null && s1 !== null && s0 !== s1) {
				out.push({
					text: M.move(t.name, distance(s1 - s0), s1 > s0),
					detail: span(after.zone, s0, s1),
				});
			} else if (e0 !== null && e1 !== null && e0 !== e1) {
				out.push({
					text: M.ends(t.name, distance(e1 - e0), e1 > e0),
					detail: span(after.zone, e0, e1),
				});
			}
		}
		const had = new Set(b.allocated);
		const has = new Set(t.allocated);
		for (const p of t.allocated) {
			if (!had.has(p)) out.push({ text: M.assign(name(after, p), t.name), detail: null });
		}
		for (const p of b.allocated) {
			if (!has.has(p)) out.push({ text: M.unassign(name(before, p), t.name), detail: null });
		}
		if (b.name !== t.name) out.push({ text: M.rename(b.name, t.name), detail: null });
		if (b.written && t.written) {
			for (const text of taskClauses(t.name, b.written, t.written))
				out.push({ text, detail: null });
		}
	}
	for (const [id, n] of after.names) {
		const was = before.names.get(id);
		if (was === undefined) out.push({ text: M.addPerson(n), detail: null });
		else if (was !== n) out.push({ text: M.rename(was, n), detail: null });
		const [a, b] = [before.people?.get(id), after.people?.get(id)];
		if (a && b) for (const text of personClauses(n, a, b)) out.push({ text, detail: null });
	}
	for (const [id, n] of before.names) {
		if (!after.names.has(id)) out.push({ text: M.removePerson(n), detail: null });
	}
	return out;
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "+16", "-8": booked minutes as whole hours with a sign (one decimal when not whole). */
function hours(min: number): [string, string] {
	const h = Math.round((Math.abs(min) / 60) * 10) / 10;
	return [min < 0 ? '-' : '+', String(h)];
}

/**
 * GitHub acts on what a commit message says: "Fix #12" closes an issue and "@ana" tells somebody. A name
 * in the plan (often an issue's title) must do neither, so what the app writes has a zero-width space there.
 */
const inert = (text: string): string =>
	text
		.replace(/([#@])(?=\w)/g, '$1\u200b')
		.replace(/\b(GH-)(?=\d)/gi, '$1\u200b')
		.replace(/(\/(?:issues|pull)\/)(?=\d)/gi, '$1\u200b');

export const commitMessage: CommitMessageFn = (before, after, files) => {
	const clauses = before ? clausesOf(before, after) : [];
	const sorted: readonly WorkspacePath[] = [...files].sort();
	const shown = clauses.slice(0, SUBJECT_CLAUSES).map((c) => c.text);
	if (clauses.length > SUBJECT_CLAUSES) shown.push(M.more(clauses.length - SUBJECT_CLAUSES));
	const subject = shown.length > 0 ? capital(shown.join('; ')) : M.edit(sorted);
	const body: string[] = clauses.map(
		(c) => `- ${capital(c.text)}${c.detail === null ? '' : ` (${c.detail})`}`,
	);
	if (before) {
		const [f0, f1] = [instant(before, before.finish), instant(after, after.finish)];
		if (f0 !== null && f1 !== null && f0 !== f1)
			body.push(M.finish(...spanParts(after.zone, f0, f1)));
		const people = new Set([...before.booked.keys(), ...after.booked.keys()]);
		const changed: string[] = [];
		for (const p of [...people].sort()) {
			const d = (after.booked.get(p) ?? 0) - (before.booked.get(p) ?? 0);
			if (d === 0) continue;
			const [sign, h] = hours(d);
			changed.push(M.bookedOne(after.names.get(p) ?? before.names.get(p) ?? p, sign, h));
		}
		if (changed.length > 0) body.push(M.booked(changed.join(', ')));
	}
	if (sorted.length > 0) body.push(M.files(sorted.join(', ')));
	return { subject: inert(subject), body: inert(body.join('\n')) };
};

/** The message as one string: subject, a blank line, the body (types.ts `WriteRequest.message`). */
export function messageText(m: { readonly subject: string; readonly body: string }): string {
	return m.body === '' ? m.subject : `${m.subject}\n\n${m.body}`;
}
