// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Shifts (phase-5.md 5.4): other working hours for a person, for a while. Checked with native tj3:
 *
 * - **`addShift`** declares one: `shift early "Early" { workinghours mon - fri 6:00 - 14:00 }`, days
 *   with the same hours on one line. A day without hours is off; a day left out keeps the plan's.
 *   Shift ids are one flat list, also those inside another shift (`id-collision`). A shift must be
 *   declared above the people on it, so it goes after the last one that stands above every resource,
 *   else right after the project header.
 * - **`assignShift`** adds `early 2026-03-02 - 2026-03-07` to the person's last `shifts` list, by date,
 *   or writes one; also where the list would be out of order for TaskJuggler (shifts-order.ts). For that time the shift's hours replace the person's own; time off still counts. The
 *   lists add up, with those of the groups above. TaskJuggler refuses two that share time, also the
 *   same shift twice (`shift_assignment_overlap`): `conflicting-attribute` at the other one. For a
 *   group that includes what its members have, who take the group's shifts when they are declared.
 *   `unknown-target` for a shift that is not declared above the list.
 * - **`removeShift`** takes the person off that shift from `start` to `end`: an assignment inside goes,
 *   one over an edge is trimmed, one around it becomes two, in one list or in a statement each.
 *   `inherited` when some of that time is the group's, `conflicting-attribute` when it is only another
 *   scenario's, or when a statement that goes had overwritten another scenario's above it.
 * - Dates may lie outside the project: TaskJuggler takes them, and they do nothing.
 * - `shift` for `shifts` in a resource is TaskJuggler's old spelling, read and extended as it is.
 *
 * Reading them, also for a view: shifts-read.ts. Lazy: importing this module registers the three.
 */
import type { ResourceSymbol, SourceRange } from '../index';
import {
	dateFromEpoch,
	isId,
	printDate,
	printInterval,
	printWorkingHours,
	resolveInterval,
	workingHoursFrom,
	type Weekday,
} from '../values';
import { addHandlers } from './apply';
import { readDays } from './bookings-checks';
import { quoted } from './custom-text';
import {
	appendListItem,
	fileText,
	insertStatement,
	lineBreakNear,
	lineIndent,
	removeListItems,
	removeStatement,
	replaceSpan,
	startsLine,
	statementNode,
	type Placement,
} from './layout';
import { checkBodyMacros } from './lists';
import { hasComment, insertOwn, reading, uncovered } from './opaque-body';
import { projectOf } from './project';
import {
	fileOf,
	otherScenarioSites,
	ownSites,
	readBefore,
	resourceAncestors,
	resourceOf,
} from './props';
import { subtree } from './refs';
import { checkSafeText } from './refuse';
import { putsOutOfOrder } from './shifts-order';
import { allItems, fromGroups, itemsOf, KEYWORDS, shiftsOf, type Item } from './shifts-read';
import { topMacros, topStatements } from './top-level';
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

/** `workinghours` lines of a new shift: days with the same hours together, in the order given. */
function hoursText(hours: IntentOf<'addShift'>['hours'], at: SourceRange): string[] | Refused {
	const bad = refused('invalid-value', [at]);
	if (hours.length === 0 || new Set(hours.map(([d]) => d)).size < hours.length) return bad;
	const groups = new Map<string, { days: Weekday[]; list: (typeof hours)[number][1] }>();
	for (const [day, list] of hours) {
		const key = list.map((r) => r.join('-')).join();
		const g = groups.get(key);
		if (g) g.days.push(day);
		else groups.set(key, { days: [day], list });
	}
	const out: string[] = [];
	for (const { days, list } of groups.values()) {
		const wh = workingHoursFrom(days, list.length > 0 ? list : 'off');
		const text = wh.ok ? printWorkingHours(wh.value) : wh;
		if (!text.ok) return bad;
		out.push(`workinghours ${text.value}`);
	}
	return out;
}

export function planAddShift(ctx: EditContext, intent: IntentOf<'addShift'>): IntentPlan {
	const p = projectOf(ctx);
	if (isRefused(p)) return p;
	const { header, block } = p.decl;
	const { id } = intent;
	if (!isId(id) || id.includes('.') || intent.name.trim() === '')
		return refused('invalid-value', [header]);
	const name = checkSafeText(intent.name, [header]) ?? quoted(intent.name, [header]);
	if (isRefused(name)) return name;
	const lines = hoursText(intent.hours, header);
	if (isRefused(lines)) return lines;
	const macros = topMacros(ctx, 'shift');
	if (macros) return macros;
	const taken = shiftsOf(ctx).filter((s) => s.id === id);
	if (taken.length > 0)
		return refused(
			'id-collision',
			taken.map((s) => s.at),
		);
	const people = [...ctx.index.resources.values()].map((r) => r.decl.header);
	const last = topStatements(ctx, 'shift')
		.filter((s) => people.every((r) => readBefore(ctx, s, r)))
		.pop();
	const place: Placement = { after: last ?? block };
	const file = fileOf(ctx, last ?? block);
	if (isRefused(file)) return file;
	const ops = insertStatement(
		file,
		null,
		`shift ${id} ${name} {\n\t${lines.join('\n\t')}\n}`,
		place,
	);
	return isRefused(ops) ? ops : reading(ops, last ? [last] : []);
}

/** Macros in the person's bodies, and those of the groups above, that may write shifts. */
function hidden(ctx: EditContext, sym: ResourceSymbol): Refused | null {
	for (const r of [sym, ...resourceAncestors(ctx, sym).map((a) => a.res)]) {
		const macro = checkBodyMacros(ctx.ws, ctx.index, r, [...KEYWORDS]);
		if (macro) return macro;
	}
	return null;
}

interface Asked {
	readonly sym: ResourceSymbol;
	readonly text: string;
	readonly start: number;
	readonly end: number;
}

/** The person and the days of an intent. */
function asked(ctx: EditContext, intent: IntentOf<'assignShift' | 'removeShift'>): Asked | Refused {
	const sym = resourceOf(ctx, intent.resource);
	if (isRefused(sym)) return sym;
	const at = [sym.decl.header];
	const macro = hidden(ctx, sym);
	if (macro) return macro;
	const iv = readDays(intent.start, intent.end);
	if (isRefused(iv) || iv.end === null) return refused('invalid-value', at);
	const text = printInterval(iv);
	const c = ctx.index.contextAt(sym.decl.block.file, sym.decl.block.from);
	if (c.unknown.has('zone')) return refused('unsupported-form', at);
	const r = resolveInterval(iv, c);
	if (!r.ok) {
		const off = r.error.code === 'misaligned-date' || r.error.code === 'duration-not-aligned';
		return refused(off ? 'booking-resolution' : 'invalid-value', at);
	}
	if (!text.ok || r.value[0] >= r.value[1]) return refused('invalid-value', at);
	return { sym, text: text.value, start: r.value[0], end: r.value[1] };
}

export function planAssignShift(ctx: EditContext, intent: IntentOf<'assignShift'>): IntentPlan {
	const a = asked(ctx, intent);
	if (isRefused(a)) return a;
	const { sym, start, end } = a;
	const { index } = ctx;
	const own = allItems(ctx, ownSites(index, sym.attrs, KEYWORDS));
	if (isRefused(own)) return own;
	if (own.some((i) => i.shift === intent.shift && i.start <= start && end <= i.end))
		return noop('already-set');
	// What a member has of its own shares the person's time too, as the member takes the group's.
	const others = allItems(ctx, [
		...fromGroups(ctx, sym),
		...subtree(index, 'resource', sym.id).flatMap(
			(id) => index.resources.get(id)?.attrs.filter((x) => KEYWORDS.has(x.keyword)) ?? [],
		),
	]);
	if (isRefused(others)) return others;
	const clash = others.filter((i) => i.start < end && start < i.end);
	if (clash.length > 0)
		return refused(
			'conflicting-attribute',
			clash.map((i) => i.at),
		);
	const decl = shiftsOf(ctx).find((s) => s.id === intent.shift);
	const last = own[own.length - 1]?.statement;
	if (!decl) return topMacros(ctx, 'shift') ?? refused('unknown-target', [sym.decl.header]);
	if (!readBefore(ctx, decl.at, last ?? sym.decl.header))
		return refused('unknown-target', [decl.at]);
	const item = `${intent.shift} ${a.text}`;
	const members = subtree(index, 'resource', sym.id);
	if (!last)
		return inOrder(ctx, members, [
			insertOwn(
				ctx,
				'resource',
				sym,
				`shifts ${item}`,
				otherScenarioSites(index, sym.attrs, KEYWORDS),
			),
		]);
	const file = fileOf(ctx, last);
	if (isRefused(file)) return file;
	const list = own.filter((i) => i.statement === last);
	const next = list.find((i) => i.start > start)?.at;
	const op = next
		? { ...replaceSpan(file, { from: next.from, to: next.from }, `${item}, `), element: last }
		: appendListItem(
				file,
				last,
				list.map((i) => i.at),
				item,
			);
	if (isRefused(op)) return op;
	const body = statementNode(file, last)?.parent?.parent ?? null;
	return inOrder(ctx, members, [
		reading([op], [last]),
		insertStatement(file, body, `shifts ${item}`, { after: last }),
	]);
}

/** The first of these edits that leaves every list of these people in order (shifts-order.ts). */
function inOrder(
	ctx: EditContext,
	people: readonly string[],
	edits: ReadonlyArray<EditOp[] | Refused>,
): IntentPlan {
	let bad: SourceRange | null = null;
	for (const ops of edits) {
		if (isRefused(ops)) return ops;
		bad = putsOutOfOrder(ctx, ops, people);
		if (!bad) return ops;
	}
	return refused('conflicting-attribute', bad ? [bad] : []);
}

/** The date `epoch` is written as where `at` is read. */
function dateAt(ctx: EditContext, epoch: number, at: SourceRange): string | null {
	const c = ctx.index.contextAt(at.file, at.from);
	const d = Number.isFinite(epoch) ? dateFromEpoch(epoch, c) : null;
	const text = d && printDate({ kind: 'date', date: d });
	return text?.ok ? text.value : null;
}

/** What is left of an item without [start, end), as written; null when it cannot be written. */
function rest(ctx: EditContext, i: Item, start: number, end: number): string[] | null {
	const out: string[] = [];
	const part = (from: number, to: number): boolean => {
		if (from >= to) return true;
		const [a, b] = [dateAt(ctx, from, i.at), dateAt(ctx, to, i.at)];
		if (a !== null && b !== null) out.push(`${i.shift} ${a} - ${b}`);
		return a !== null && b !== null;
	};
	return part(i.start, Math.min(i.end, start)) && part(Math.max(i.start, end), i.end) ? out : null;
}

export function planRemoveShift(ctx: EditContext, intent: IntentOf<'removeShift'>): IntentPlan {
	const a = asked(ctx, intent);
	if (isRefused(a)) return a;
	const { sym, start, end } = a;
	const { index } = ctx;
	const over = (i: Item): boolean => i.shift === intent.shift && i.start < end && start < i.end;
	const team = allItems(ctx, fromGroups(ctx, sym));
	if (isRefused(team)) return team;
	const theirs = team.filter(over).map((i) => i.at);
	if (theirs.length > 0) return refused('inherited', theirs);
	const sites = ownSites(index, sym.attrs, KEYWORDS);
	const removed: SourceRange[] = [];
	const ops: EditOp[] = [];
	/** The same with a statement for each shift. */
	const apart: EditOp[] = [];
	let commented = false;
	for (const { statement } of sites) {
		const items = itemsOf(ctx, statement);
		if (isRefused(items)) return items;
		const file = fileOf(ctx, statement);
		if (isRefused(file)) return file;
		if (!items.some(over)) continue;
		const text = fileText(file);
		const gone: number[] = [];
		const left: string[] = [];
		for (const [n, i] of items.entries()) {
			const parts = over(i) ? rest(ctx, i, start, end) : [text.slice(i.at.from, i.at.to)];
			if (!parts || (over(i) && hasComment(ctx, i.at))) return refused('unsupported-form', [i.at]);
			left.push(...parts);
			if (parts.length === 0) gone.push(n);
			else if (over(i)) ops.push(replaceSpan(file, i.at, parts.join(', ')));
		}
		if (left.length === 0) removed.push(statement);
		const comment = hasComment(ctx, statement);
		commented ||= comment;
		const head = text.slice(statement.from, items[0]?.at.from);
		const own = startsLine(text, statement.from);
		const between = own
			? lineBreakNear(text, statement.from) + lineIndent(text, statement.from)
			: ' ';
		apart.push(
			left.length === 0
				? removeStatement(file, statement)
				: replaceSpan(file, statement, left.map((i) => head + i).join(between)),
		);
		if (gone.length === 0) continue;
		// A block comment between two items could end elsewhere once their lines are joined.
		if (items.length > 1 && comment) return refused('unsupported-form', [statement]);
		ops.push(
			...(removeListItems(
				file,
				items.map((i) => i.at),
				gone,
			) ?? [removeStatement(file, statement)]),
		);
	}
	const statements = sites.map((s) => s.statement);
	const others = otherScenarioSites(index, sym.attrs, KEYWORDS);
	if (ops.length > 0) {
		const left = statements.filter((s) => !removed.includes(s));
		const shown = uncovered(ctx, others, removed, left);
		if (shown.length > 0) return refused('conflicting-attribute', shown);
		return inOrder(ctx, subtree(index, 'resource', sym.id), [
			reading(ops, statements),
			...(commented ? [] : [reading(apart, statements)]),
		]);
	}
	const items = allItems(ctx, others);
	if (isRefused(items)) return items;
	const at = items.filter(over).map((i) => i.at);
	if (at.length > 0) return refused('conflicting-attribute', at);
	return noop('not-present');
}

addHandlers(
	{
		addShift: { plan: planAddShift },
		assignShift: { plan: planAssignShift },
		removeShift: { plan: planRemoveShift },
	},
	lateEditNames,
);
