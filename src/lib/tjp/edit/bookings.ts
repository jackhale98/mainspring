// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `addBooking` and `removeBooking` (phase-5.md 5.4): work a person did, written in the task it was
 * done on, as the manual advises. A task with a booking gets no other work before `now`; its rest is
 * planned from there.
 *
 * **What is written.** `booking ana 2026-01-05 - 2026-01-07 { sloppy 2 }`, prefixed with the scenario
 * unless that is the top one.
 *
 * - The end is a date, also when the intent gives `+2d`: TaskJuggler's `+2d` is 48 hours, which is
 *   not two days where the clock changes.
 * - Always `sloppy 2`. TaskJuggler refuses a booking that spans a night, a lunch break or a day off
 *   without it (`booking_no_duty`, `booking_on_vacation`); with it those hours are skipped, and what is
 *   booked is exactly the person's working time in the range (checked natively). Work outside working
 *   hours would need `overtime`, which this never writes.
 *
 * **Next to a booking there is.** When one of the person's bookings of this task, in this scenario
 * and of the form above, ends where the new days start, its end moves; else when one starts where
 * they end, its start moves. So a run of days stays one interval however it was entered. Days that
 * touch none get a line of their own, after the person's last one, else after the task's last
 * booking, else in the place of `complete`. Days already recorded on the task are `already-set`.
 *
 * `removeBooking` takes the range of a booking's statement, or of one of its intervals, as the index
 * gives it (`BookingSite`): that line goes, or that interval with one comma. `target-changed` when the
 * range was read in another version than the index's (ADR-0018 decision 6), as for a `LeaveRef`.
 *
 * Refusals: bookings-checks.ts. A place in a file read in several visits is `shared-declaration`: the
 * line would record the work once for each.
 */
import type { TjpFile } from '../document';
import { statementsIn, type SourceRange } from '../tree';
import type { BookingInterval, BookingSite, TaskSymbol } from '../index';
import { intervalSpan, readBooking, type WrittenInterval } from '../index/booking';
import { dateFromEpoch, printDate } from '../values';
import { resourceText } from './allocation';
import { addHandlers, type IntentHandler } from './apply';
import {
	checkGroups,
	checkMacros,
	checkOverlap,
	checkPerson,
	checkPurge,
	checkScenario,
	checkStart,
	checkTask,
	inScenario,
	readDays,
	resolveDays,
	scenariosOf,
	statusDate,
} from './bookings-checks';
import { topScenario } from './dep-graph';
import {
	fileText,
	insertStatement,
	removeListItems,
	removeStatement,
	statementNode,
	type Placement,
} from './layout';
import { fileOf, pointOf, readBefore, resourceOf } from './props';
import { taskOf } from './task-attrs-checks';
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
import { lateEditNames } from '../../strings-edit-names';

const sameRange = (a: SourceRange, b: SourceRange): boolean =>
	a.file === b.file && a.from === b.from && a.to === b.to;

const inside = (r: SourceRange, o: SourceRange): boolean =>
	r.file === o.file && o.from <= r.from && r.to <= o.to;

/** The written interval at `at`, read again from the statement (the index keeps instants only). */
export function writtenAt(
	ctx: EditContext,
	site: BookingSite,
	at: SourceRange,
): WrittenInterval | undefined {
	const file = ctx.ws.files.get(site.statement.file);
	const node = file && statementNode(file, site.statement);
	const parts = node && readBooking(node, fileText(file));
	return parts?.intervals?.find((iv) => {
		const s = intervalSpan(iv);
		return s.from === at.from && s.to === at.to;
	});
}

/** The date `epoch` is written as where `at` is read. */
export function dateAt(ctx: EditContext, epoch: number, at: SourceRange): string | Refused {
	const d = dateFromEpoch(epoch, ctx.index.contextAt(at.file, at.from));
	const text = d && printDate({ kind: 'date', date: d });
	return text?.ok ? text.value : refused('unsupported-form', [at]);
}

/** Moves the end (or the start) of an interval of `site` to `epoch`. */
function extend(
	ctx: EditContext,
	site: BookingSite,
	iv: BookingInterval,
	bound: 'start' | 'end',
	epoch: number,
): readonly EditOp[] | Refused {
	const written = writtenAt(ctx, site, iv.at);
	if (!written) return refused('unsupported-form', [iv.at]);
	const { start, end } = written.spans;
	const text = dateAt(ctx, epoch, iv.at);
	if (isRefused(text)) return text;
	const op = (from: number, to: number, before: string, tail = ''): EditOp => ({
		file: iv.at.file,
		from,
		to,
		insert: before + text + tail,
		element: { from: iv.at.from, to: iv.at.to },
		select: { from: before.length, to: before.length + text.length },
		opaque: [site.statement],
	});
	if (bound === 'end') return [end ? op(end.from, end.to, '- ') : op(start.to, start.to, ' - ')];
	if (written.value.end?.kind === 'date') return [op(start.from, start.to, '')];
	// `+2d` and a single day count from the start, which moves.
	const last = dateAt(ctx, iv.end, iv.at);
	return isRefused(last) ? last : [op(start.from, iv.at.to, '', ` - ${last}`)];
}

/** Whether the text an op replaces holds a comment. */
const hasComment = (ctx: EditContext, op: EditOp): boolean =>
	/#|\/\*/.test(ctx.ws.files.get(op.file)?.text.sliceString(op.from, op.to) ?? '');

/** Where a new line goes (module comment). */
function placeOf(ctx: EditContext, task: TaskSymbol, own: readonly BookingSite[]): Placement {
	const { block } = task.decl;
	const mine = own.filter((b) => inside(b.statement, block)).pop();
	if (mine) return { after: mine.statement };
	const file = ctx.ws.files.get(block.file);
	const node = file && statementNode(file, block);
	const body = node?.getChild('Body');
	const direct = new Set((body ? statementsIn(body) : []).map((s) => s.from));
	const last = task.attrs
		.filter((a) => a.keyword === 'booking' && inside(a.statement, block))
		.filter((a) => direct.has(a.statement.from))
		.pop();
	return last ? { after: last.statement } : { scope: 'task', keyword: 'complete' };
}

export function planAddBooking(ctx: EditContext, intent: IntentOf<'addBooking'>): IntentPlan {
	const { index } = ctx;
	const task = taskOf(ctx, intent.task);
	if (isRefused(task)) return task;
	const res = resourceOf(ctx, intent.resource);
	if (isRefused(res)) return res;
	const scenario = checkScenario(ctx, intent.scenario);
	if (isRefused(scenario)) return scenario;
	const person = checkPerson(ctx, res);
	if (person) return person;
	const counts = scenariosOf(ctx, scenario);
	for (const s of counts) {
		const bad = checkTask(ctx, task, s);
		if (bad) return bad;
	}
	const hidden = checkMacros(ctx, task, res) ?? checkPurge(ctx, task);
	if (hidden) return hidden;

	const at = [task.decl.header];
	const days = readDays(intent.start, intent.end);
	if (isRefused(days)) return refused('invalid-value', at);
	const { block } = task.decl;
	const range = resolveDays(days, index.contextAt(block.file, block.from), at);
	if (isRefused(range)) return range;
	const [from, to] = range;

	const own = index.bookings.filter(
		(b) =>
			b.owner === 'task' &&
			b.task === task.id &&
			b.resource === res.id &&
			inScenario(index, b, scenario),
	);
	if (own.some((b) => b.intervals?.some((iv) => iv.start <= from && to <= iv.end)))
		return noop('already-set');
	const now = statusDate(index);
	if (now !== null && to > now) return refused('booking-future', at);
	for (const s of counts) {
		const bad = checkStart(ctx, task, s, to) ?? checkGroups(ctx, task, s, range);
		if (bad) return bad;
	}
	const clash = checkOverlap(ctx, res.id, scenario, range);
	if (clash) return clash;

	const plain = own.filter((b) => b.textOnly === null && b.sloppy === 2 && b.overtime === 0);
	for (const bound of ['end', 'start'] as const)
		for (const site of plain)
			for (const iv of site.intervals ?? [])
				if (bound === 'end' ? iv.end === from : iv.start === to) {
					const ops = extend(ctx, site, iv, bound, bound === 'end' ? to : from);
					// A comment inside the dates would go: the days get a line of their own then.
					if (isRefused(ops) || ops.every((op) => !hasComment(ctx, op))) return ops;
				}

	const file = fileOf(ctx, block);
	if (isRefused(file)) return file;
	const who = resourceText(ctx, res.id, block.file);
	if (isRefused(who)) return who;
	const first = dateAt(ctx, from, block);
	const last = dateAt(ctx, to, block);
	if (isRefused(first)) return first;
	if (isRefused(last)) return last;
	const prefix = scenario === topScenario(index) ? '' : `${scenario}:`;
	const head = `${prefix}booking ${who} `;
	const dates = `${first} - ${last}`;
	const ops = insertStatement(
		file,
		block,
		`${head}${dates} { sloppy 2 }`,
		placeOf(ctx, task, own),
		{ select: { from: head.length, to: head.length + dates.length } },
	);
	if (isRefused(ops)) return ops;
	return readBefore(ctx, res.decl.header, pointOf(ops) ?? block)
		? ops
		: refused('booking-person-later', [res.decl.header]);
}

export function planRemoveBooking(ctx: EditContext, intent: IntentOf<'removeBooking'>): IntentPlan {
	const { booking: ref, basedOn } = intent;
	if (basedOn !== ctx.index.version) return refused('target-changed', [ref]);
	const task = taskOf(ctx, intent.task);
	if (isRefused(task)) return task;
	let known = false;
	for (const site of ctx.index.bookings) {
		const i = site.intervals?.findIndex((iv) => sameRange(iv.at, ref)) ?? -1;
		if (i < 0 && !sameRange(site.statement, ref)) continue;
		if (site.textOnly)
			return refused('text-only', [site.statement], { textOnly: site.textOnly.reason });
		if (site.task !== task.id) {
			known = true;
			break;
		}
		const file = fileOf(ctx, site.statement);
		if (isRefused(file)) return file;
		const items = (site.intervals ?? []).map((iv) => iv.at);
		// TaskJuggler ends a block comment at the last mark of its line, so joined lines could lose
		// what is between two of them.
		if (i >= 0 && items.length > 1 && blockComments(file, site.statement) > 1)
			return refused('unsupported-form', [site.statement]);
		const ops = (i >= 0 && removeListItems(file, items, [i])) || [
			removeStatement(file, site.statement),
		];
		return ops.map((op) => ({ ...op, opaque: [site.statement] }));
	}
	// The version is the index's, so the range was carried here from an older one (edits-rebase.ts).
	return refused(known ? 'unknown-target' : 'target-changed', [ref]);
}

/** Block comments on the lines a statement is on. */
export function blockComments(file: TjpFile, st: SourceRange): number {
	const from = file.text.lineAt(st.from).from;
	return file.text.sliceString(from, file.text.lineAt(st.to).to).split('/*').length - 1;
}

export const BOOKING_HANDLERS: {
	readonly addBooking: IntentHandler<'addBooking'>;
	readonly removeBooking: IntentHandler<'removeBooking'>;
} = {
	addBooking: { plan: planAddBooking },
	removeBooking: { plan: planRemoveBooking },
};

// Not in apply.ts's list: the views that record work load this module (addHandlers).
addHandlers(BOOKING_HANDLERS, lateEditNames);
