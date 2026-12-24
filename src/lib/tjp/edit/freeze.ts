// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `freeze` and `unfreeze` (ADR-0029, phase-5.md release 10); importing this module adds them and
 * `clearBookings` (freeze-clear.ts) to the edit API, with the texts of their refusals.
 *
 * `freeze` writes three things, each only where it differs from what is there, so freezing again with the
 * same work and date is `already-set`:
 *
 * - the bookings file (freeze-file.ts), which must be in the workspace (`Workspace.addFile`, as for a
 *   baseline), else `unknown-target`. It is the app's own: with anything else in it, or read from
 *   another place than the main file, `freeze-unreadable`;
 * - in the header `now`, so that it is midnight in the plan's zone also where the `now` is read before
 *   the `timezone`, and `trackingscenario` where the plan has none, at the end, after every `scenario`;
 * - the `include`, last in the main file: a booking names its task and its person, so both must be read
 *   before it. A freeze moves it down when something was added after it.
 *
 * `unfreeze` empties the file and takes the `include` and the `trackingscenario` out; the status date stays.
 * A `trackingscenario` below the top scenario stays too: no freeze writes one, and the next would go to
 * another scenario without it.
 */
import type { IncludeEdge } from '../../workspace/includes';
import type { TjpFile } from '../document';
import type { AttrSite } from '../index';
import { statementsIn } from '../tree';
import { dateFromEpoch, parseDate, printDate, resolveDate } from '../values';
import { addHandlers } from './apply';
import { bookingScenario, unreadTracking } from './bookings-checks';
import { topScenario } from './dep-graph';
import { planClearBookings } from './freeze-clear';
import {
	bookingsPath,
	lineOps,
	printBookings,
	readBookings,
	type BookingsFile,
} from './freeze-file';
import { checkHiddenIncludes, placeInclude } from './include-add';
import { fileText, insertStatement, removeStatement } from './layout';
import { planSetProjectAttr, projectMacros, projectOf } from './project';
import { fileOf, removeSites } from './props';
import {
	isNoop,
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type SourceRange,
} from './types';
import { lateEditNames } from '../../strings-edit-names';
import '../../strings-freeze';

/** Where the zone and everything else of the header is known: the end of the main file. */
export const planContext = (ctx: Pick<EditContext, 'ws' | 'index'>) =>
	ctx.index.contextAt(ctx.ws.entry, ctx.ws.files.get(ctx.ws.entry)?.text.length ?? 0);

/** The instant of a day, midnight in the plan's zone; or `invalid-value`. */
export function untilOf(ctx: Pick<EditContext, 'ws' | 'index'>, day: string): number | Refused {
	const c = planContext(ctx);
	if (c.unknown.has('zone')) return refused('unsupported-form');
	const d = parseDate(day.trim());
	const r = d.ok ? resolveDate(d.value, c) : d;
	return r.ok ? r.value : refused('invalid-value');
}

export const trackingSites = (ctx: Pick<EditContext, 'index'>): AttrSite[] =>
	(ctx.index.project?.attrs ?? []).filter((a) => a.keyword === 'trackingscenario');

export interface Kept {
	/** Null when the workspace has no such file. */
	readonly file: TjpFile | null;
	readonly has: BookingsFile;
	readonly include: IncludeEdge | null;
}

/**
 * The plan's bookings file, or why the app cannot write it; `tag` is the prefix its lines must have, null
 * for any.
 */
export function keptFile(
	ctx: Pick<EditContext, 'ws' | 'index'>,
	tag: string | null,
): Kept | Refused {
	const path = bookingsPath(ctx.ws.entry);
	const file = ctx.ws.files.get(path) ?? null;
	const has = readBookings(file ? fileText(file) : '');
	const all: SourceRange = { file: path, from: 0, to: file?.text.length ?? 0 };
	if (!has || (tag !== null && [...has.scenarios].some((s) => s !== tag)))
		return refused('freeze-unreadable', [all]);
	const edges = ctx.ws.includes.edges.filter((e) => e.target === path);
	const [first] = edges;
	const plain = (e: IncludeEdge): boolean =>
		e.from === ctx.ws.entry &&
		e.parentVisit === 0 &&
		e.top === 'global' &&
		e.visit !== null &&
		!e.written.taskPrefix &&
		!e.written.resourcePrefix;
	if (edges.length > 1 || (first && !plain(first)))
		return refused(
			'freeze-unreadable',
			edges.map((e) => e.site),
		);
	return { file, has, include: first ?? null };
}

/** The `include`, last in the main file (module comment). */
function includeOps(ctx: EditContext, kept: Kept): EditOp[] | Refused {
	const { entry } = ctx.ws;
	const file = ctx.ws.files.get(entry);
	if (!file) return refused('unknown-target');
	const last = statementsIn(file.tree.topNode).pop();
	const { include } = kept;
	if (include && last?.from === include.site.from) return [];
	const put =
		checkHiddenIncludes(ctx.ws) ??
		placeInclude(ctx, file, { type: 'addInclude', file: bookingsPath(entry), kind: 'tasks' });
	if (isRefused(put) || !include) return put;
	return [removeStatement(file, include.site), ...put];
}

/** `now` and `trackingscenario` in the header (module comment). */
function headerOps(ctx: EditContext, until: number, scenario: string): EditOp[] | Refused {
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const unread = unreadTracking(ctx);
	if (unread) return refused('text-only', [unread]);
	const hidden = projectMacros(ctx, p, ['trackingscenario', 'scenario']);
	if (hidden) return hidden;
	const at = p.attrs.filter((a) => a.keyword === 'now').pop()?.statement;
	const c = at ? ctx.index.contextAt(at.file, at.from) : planContext(ctx);
	const date = c.unknown.has('zone') ? null : dateFromEpoch(until, c);
	const text = date && printDate({ kind: 'date', date });
	if (!text?.ok) return refused('unsupported-form', [at ?? p.decl.header]);
	const now = planSetProjectAttr(ctx, { type: 'setProjectAttr', attr: 'now', value: text.value });
	if (isRefused(now)) return now;
	const ops = isNoop(now) ? [] : [...now];
	const tracked = bookingScenario(ctx.ws, ctx.index) ?? topScenario(ctx.index);
	if (tracked !== scenario) return refused('stale');
	if (trackingSites(ctx).length > 0) return ops;
	const file = fileOf(ctx, p.decl.block);
	if (isRefused(file)) return file;
	const track = `trackingscenario ${scenario}`;
	// A header without a body gets one, with both.
	const [bare] = ops;
	const body = file.text.sliceString(p.decl.block.from, p.decl.block.to).endsWith('}');
	const line = bare && !body ? `now ${text.value}\n${track}` : track;
	const put = insertStatement(file, p.decl.block, line, 'end');
	if (isRefused(put)) return put;
	if (line !== track) return put;
	// In an empty body on one line both go to the same place, each with the blanks around it.
	const second = put.map((op) =>
		bare?.from === op.from && bare.insert.endsWith(' ')
			? { ...op, insert: op.insert.trimStart() }
			: op,
	);
	return [...ops, ...second];
}

export function planFreezeEdit(ctx: EditContext, intent: IntentOf<'freeze'>): IntentPlan {
	if (intent.basedOn !== ctx.index.version) return refused('target-changed');
	const { tasks, resources } = ctx.index;
	const items = [...intent.work.flatMap((w) => w.items), ...intent.starts];
	if (items.some((x) => !tasks.has(x.task)) || intent.work.some((w) => !resources.has(w.resource)))
		return refused('unknown-target');
	const until = untilOf(ctx, intent.until);
	if (isRefused(until)) return until;
	const tag = intent.scenario === topScenario(ctx.index) ? '' : intent.scenario;
	const kept = keptFile(ctx, tag);
	if (isRefused(kept)) return kept;
	if (!kept.file) return refused('unknown-target');
	const text = printBookings(
		intent.work,
		intent.starts,
		tag === '' ? '' : `${tag}:`,
		planContext(ctx),
	);
	if (text === null) return refused('unsupported-form');
	const main = ctx.ws.files.get(ctx.ws.entry);
	const crlf = kept.file.text.length === 0 && main && /\r\n/.test(fileText(main));
	const header = headerOps(ctx, until, intent.scenario);
	if (isRefused(header)) return header;
	const include = includeOps(ctx, kept);
	if (isRefused(include)) return include;
	const ops = [
		...lineOps(kept.file, crlf ? text.replace(/\n/g, '\r\n') : text),
		...header,
		...include,
	];
	return ops.length === 0 ? noop('already-set') : ops;
}

export function planUnfreeze(ctx: EditContext): IntentPlan {
	const kept = keptFile(ctx, null);
	if (isRefused(kept)) return kept;
	const main = ctx.ws.files.get(ctx.ws.entry);
	if (!main || !kept.file || (!kept.include && kept.file.text.length === 0))
		return noop('not-present');
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const hidden = projectMacros(ctx, p, ['trackingscenario']);
	if (hidden) return hidden;
	const sites = bookingScenario(ctx.ws, ctx.index) === null ? trackingSites(ctx) : [];
	const track = removeSites(ctx, sites);
	if (isRefused(track)) return track;
	const opaque = sites.map((s) => s.statement);
	return [
		...lineOps(kept.file, ''),
		...track.map((op) => ({ ...op, opaque })),
		...(kept.include ? [removeStatement(main, kept.include.site)] : []),
	];
}

addHandlers(
	{
		freeze: { plan: planFreezeEdit },
		unfreeze: { plan: planUnfreeze },
		clearBookings: { plan: planClearBookings },
	},
	lateEditNames,
);
