// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The ready-made reports (ADR-0031 #3): definitions in TaskJuggler's language for a plan that has none
 * of its own. The engine reads them beside the plan, so the plan's text does not change; "Add to plan"
 * writes the same definition into it, where it can be changed like any other.
 *
 * Only what differs from TaskJuggler's defaults is written, so the plan's own `timeformat`,
 * `loadunit` and `balance` count, and an added definition stays short.
 *
 * TaskJuggler refuses a plan with two reports of one name, and plans often have a "Status". So for the
 * engine each has an id and a name of the app's own, with its `title` for the page; one added to the
 * plan has no id and a name that is still free there.
 */
export const READY_KINDS = ['status', 'tasks', 'gantt', 'milestones', 'people', 'costs'] as const;
export type ReadyKind = (typeof READY_KINDS)[number];

export interface ReadyOptions {
	/** The scenario on screen; null for the plan's first, which TaskJuggler shows by itself. */
	readonly scenario: string | null;
	/** The first scenario's id: a condition has to name one. */
	readonly first: string;
	/** The plan's length and size: they choose how fine a chart is. */
	readonly days: number;
	readonly tasks: number;
	/** The plan has `balance`, without which TaskJuggler gives no costs. */
	readonly costs: boolean;
}

/** Ids and names of the definitions given to the engine; a plan's own are hardly called this. */
const PREFIX = 'mainspring_';

export const READY_NAMES: Readonly<Record<ReadyKind, string>> = {
	status: 'Status',
	tasks: 'Task list',
	gantt: 'Gantt chart',
	milestones: 'Milestones',
	people: 'Who does what',
	costs: 'Costs',
};

/**
 * The columns a phone leaves out on screen, counted from 1, so that what matters stands in 390 px: the
 * notes, the bars, who does it. A saved or printed report has them all.
 */
export const PHONE_HIDES: Readonly<Record<ReadyKind, readonly number[]>> = {
	status: [3, 4, 5],
	tasks: [1, 3, 5],
	gantt: [2, 3],
	milestones: [],
	people: [],
	costs: [1],
};

type Scale = 'day' | 'week' | 'month' | 'quarter';

/**
 * A chart of about 300 to 1,200 px. A day and a week take 20 px, a month 35 and a quarter 28. With
 * many tasks the coarser one: 1,225 tasks by week took 24 s and 24 MB, by month 6 s and 3 MB.
 */
export function chartScale(days: number, tasks: number): Scale {
	if (days > 1000) return 'quarter';
	if (days > 400 || tasks > 400) return 'month';
	return days > 45 ? 'week' : 'day';
}

const CALENDAR: Readonly<Record<Scale, string>> = {
	day: 'daily',
	week: 'weekly',
	month: 'monthly',
	quarter: 'quarterly',
};

/** The definition to add to a plan, under a name no other report there has. */
export function readyDefinition(
	kind: ReadyKind,
	opts: ReadyOptions,
	name = READY_NAMES[kind],
): string {
	return definition(kind, opts, `"${name}"`, []);
}

function definition(kind: ReadyKind, opts: ReadyOptions, name: string, more: string[]): string {
	const scale = chartScale(opts.days, opts.tasks);
	const shown = opts.scenario ?? opts.first;
	const [type, formats, lines] = {
		status: [
			'taskreport',
			'html',
			['columns name, alert, complete, start, end, journal { title "Notes" width 300 }'],
		],
		tasks: [
			'taskreport',
			'html, csv',
			[
				'columns bsi { title "WBS" }, name, start, end, effort, complete, resources { title "People" }',
			],
		],
		gantt: ['taskreport', 'html', [`columns name, start, end, chart { scale ${scale} width 700 }`]],
		milestones: [
			'taskreport',
			'html, csv',
			[
				'columns name, start { title "Date" }, complete',
				`hidetask ~ismilestone(${shown})`,
				`sorttasks ${shown}.start.up`,
			],
		],
		people: [
			'resourcereport',
			'html',
			[
				`columns name, effort, ${CALENDAR[scale]} { width 700 }`,
				'hideresource ~isleaf()',
				'hidetask ~isleaf()',
				`sorttasks ${shown}.start.up`,
			],
		],
		costs: [
			'taskreport',
			'html, csv',
			['columns bsi { title "WBS" }, name, effort, cost, revenue'],
		],
	}[kind] as [string, string, string[]];
	return [
		`${type} ${name} {`,
		...more,
		`  headline "${READY_NAMES[kind]}"`,
		`  formats ${formats}`,
		...(opts.scenario === null ? [] : [`  scenarios ${opts.scenario}`]),
		...lines.map((l) => `  ${l}`),
		'}',
		'',
	].join('\n');
}

export function readyKinds(opts: ReadyOptions): ReadyKind[] {
	return READY_KINDS.filter((k) => k !== 'costs' || opts.costs);
}

/** `ReportsRequest.extra`: every ready-made report under an id `readyKindOf` knows. */
export function readyText(opts: ReadyOptions): string {
	return readyKinds(opts)
		.map((k) =>
			definition(k, opts, `${readyId(k)} "${readyId(k)}"`, [`  title "${READY_NAMES[k]}"`]),
		)
		.join('\n');
}

/** The calendar file (calendar.ts) in the view's list of reports; the engine knows nothing of it. */
export const CALENDAR_FILE = 'calendar';

/** The id of a ready-made report in the engine. */
export const readyId = (kind: ReadyKind): string => PREFIX + kind;

/** Which ready-made report an id from the engine is; null for one of the plan's own. */
export function readyKindOf(id: string): ReadyKind | null {
	return READY_KINDS.find((k) => readyId(k) === id) ?? null;
}
