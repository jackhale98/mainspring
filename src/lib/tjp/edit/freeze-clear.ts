// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `clearBookings` (ADR-0029): recorded work taken out, by hand or frozen, of a task, a person, a stretch of
 * days or any of them together. An interval over an edge is trimmed, one around both is split, and a
 * statement that has nothing left goes. A person's block in the bookings file stays when it is empty, as a
 * freeze writes one for everybody.
 *
 * - The text of an interval that changes keeps its form: `2026-01-05 - 2026-01-07` as dates, the frozen
 *   `… + 8.0h` as a start and its hours.
 * - The dates the freeze wrote for a task (freeze-file.ts) go with the last recorded work of that task, or when
 *   all of the task's is asked for, if it has no work.
 * - Work whose task, person or days a macro writes may be what is asked for: `text-only`. Nothing
 *   recorded there: `not-present`.
 */
import type { BookingSite, SourceRange } from '../index';
import { parseDate, resolveDate } from '../values';
import { blockComments, dateAt, writtenAt } from './bookings';
import { topScenario } from './dep-graph';
import { bookingsPath, hours, stamp } from './freeze-file';
import { fileText, lineBreakNear, removeListItems, removeStatements, type Removal } from './layout';
import { fileOf } from './props';
import {
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
} from './types';

type Piece = readonly [start: number, end: number];

const unread = (b: BookingSite): Refused =>
	b.textOnly
		? refused('text-only', [b.statement], { textOnly: b.textOnly.reason })
		: refused('unsupported-form', [b.statement]);

/** The instant of an edge of the range, as a date is read at `at`. */
function edge(
	ctx: EditContext,
	date: string | null,
	at: SourceRange,
	open: number,
): number | Refused {
	if (date === null) return open;
	const d = parseDate(date.trim());
	const c = ctx.index.contextAt(at.file, at.from);
	const r = d.ok && !c.unknown.has('zone') ? resolveDate(d.value, c) : null;
	return r?.ok ? r.value : refused(d.ok ? 'unsupported-form' : 'invalid-value', [at]);
}

/** An interval of `site` written again for what is left of it. */
function rewrite(
	ctx: EditContext,
	site: BookingSite,
	at: SourceRange,
	left: readonly Piece[],
): EditOp | Refused {
	const file = fileOf(ctx, at);
	if (isRefused(file)) return file;
	const text = fileText(file);
	const old = writtenAt(ctx, site, at)?.value;
	const c = ctx.index.contextAt(at.file, at.from);
	const frozen =
		old?.end?.kind === 'duration' && old.start.kind === 'date' && old.start.date.zone !== null;
	const parts: string[] = [];
	for (const [from, to] of left) {
		if (frozen) {
			parts.push(`${stamp(from, c)} + ${hours(to - from)}`);
			continue;
		}
		const [a, b] = [dateAt(ctx, from, at), dateAt(ctx, to, at)];
		if (isRefused(a)) return a;
		if (isRefused(b)) return b;
		parts.push(`${a} - ${b}`);
	}
	const own = at.file === bookingsPath(ctx.ws.entry);
	const pad = ' '.repeat(10 + (site.scenario === null ? 0 : site.scenario.length + 1));
	return {
		file: at.file,
		from: at.from,
		to: at.to,
		insert: parts.join(own ? ',' + lineBreakNear(text, at.from) + pad : ', '),
		element: { from: at.from, to: at.to },
		opaque: [site.statement],
	};
}

export function planClearBookings(ctx: EditContext, intent: IntentOf<'clearBookings'>): IntentPlan {
	const { index } = ctx;
	const { task, resource } = intent.of;
	if (task !== null && !index.tasks.has(task)) return refused('unknown-target');
	if (resource !== null && !index.resources.has(resource)) return refused('unknown-target');
	const top = topScenario(index);
	const ops: EditOp[] = [];
	const gone = new Map<string, Removal[]>();
	/** The tasks that lose work, and those that keep some. */
	const [lost, keep] = [new Set<string>(), new Set<string>()];
	for (const b of index.bookings) {
		const names =
			(intent.scenario === null || (b.scenario ?? top) === intent.scenario) &&
			(task === null || (b.task ?? task) === task) &&
			(resource === null || (b.resource ?? resource) === resource);
		if (!names) {
			if (b.task !== null) keep.add(b.task);
			continue;
		}
		const at = b.statement;
		const from = edge(ctx, intent.start, at, -Infinity);
		const to = edge(ctx, intent.end, at, Infinity);
		if (isRefused(from)) return from;
		if (isRefused(to)) return to;
		if (!b.intervals || b.textOnly || (b.task === null && task !== null)) return unread(b);
		if (b.resource === null && resource !== null) return unread(b);
		const left = b.intervals.map((iv): Piece[] => {
			if (iv.end <= from || iv.start >= to) return [[iv.start, iv.end]];
			const sides: Piece[] = [
				[iv.start, Math.min(iv.end, from)],
				[Math.max(iv.start, to), iv.end],
			];
			return sides.filter(([a, z]) => a < z);
		});
		const cut = b.intervals.map(
			(iv, i) =>
				left[i]?.length !== 1 || left[i]?.[0]?.[0] !== iv.start || left[i]?.[0]?.[1] !== iv.end,
		);
		if (b.task !== null) {
			if (cut.includes(true)) lost.add(b.task);
			if (left.some((x) => x.length > 0)) keep.add(b.task);
		}
		if (!cut.includes(true)) continue;
		const file = fileOf(ctx, at);
		if (isRefused(file)) return file;
		if (left.every((x) => x.length === 0)) {
			gone.set(at.file, [...(gone.get(at.file) ?? []), { stmt: at }]);
			continue;
		}
		// TaskJuggler ends a block comment at the last mark of its line (bookings.ts).
		if (blockComments(file, at) > 1) return refused('unsupported-form', [at]);
		const items = b.intervals.map((iv) => iv.at);
		const empty = left.flatMap((x, i) => (x.length === 0 ? [i] : []));
		for (const op of removeListItems(file, items, empty) ?? []) ops.push({ ...op, opaque: [at] });
		for (const [i, iv] of b.intervals.entries()) {
			const rest = left[i] ?? [];
			if (!cut[i] || rest.length === 0) continue;
			const op = rewrite(ctx, b, iv.at, rest);
			if (isRefused(op)) return op;
			ops.push(op);
		}
	}
	const own = bookingsPath(ctx.ws.entry);
	if (resource === null && intent.start === null && intent.end === null)
		for (const id of task === null ? index.tasks.keys() : [task])
			if (index.tasks.get(id)?.supplements.some((s) => s.block.file === own)) lost.add(id);
	if (lost.size === 0) return noop('not-present');
	for (const id of lost)
		if (!keep.has(id))
			for (const s of index.tasks.get(id)?.supplements ?? [])
				if (s.block.file === own) gone.set(own, [...(gone.get(own) ?? []), { stmt: s.block }]);
	for (const [path, list] of gone) {
		const file = ctx.ws.files.get(path);
		if (!file) return refused('unknown-target');
		const opaque = list.map((r) => r.stmt);
		ops.push(...removeStatements(file, list).map((op) => ({ ...op, opaque })));
	}
	return ops;
}
