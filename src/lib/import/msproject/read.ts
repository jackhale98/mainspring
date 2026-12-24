// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a plan saved from Microsoft Project as XML says (types.ts `MspProject`), or why it cannot be read:
 *
 * - `mpp`: Project's own format, a compound document. The app says how to save it as XML.
 * - `empty`: nothing in it, or a project without a task that could be taken over.
 * - `cut-off`: the text ends before the project does. Half a plan would look like a whole one.
 * - `not-project`: XML of something else. MSBuild has a `Project` too, in a namespace of its own.
 *
 * Tasks, people and assignments are read as they end and then dropped, so that a file with work by the
 * day (`TimephasedData`, most of what a large file is) does not fill the memory.
 */
import { Fields, dayOf, hoursOf } from './fields';
import { repeats } from './repeats';
import type {
	LinkType,
	MspAssignment,
	MspCalendar,
	MspException,
	MspExtra,
	MspLink,
	MspProject,
	MspResource,
	MspTask,
	ReadResult,
	Wall,
} from './types';
import { decodeXml, walkXml, type XmlNode } from './xml';

const NAMESPACE = 'http://schemas.microsoft.com/project';
const MPP = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const LINKS: readonly LinkType[] = ['ff', 'fs', 'sf', 'ss'];
/** What a file may cost in days of repeated exceptions, and how many exceptions it may have. */
const MAX_DAYS = 2_000_000;
const MAX_EXCEPTIONS = 20_000;
/** 1970 to 2036: before and after, TaskJuggler reads no date. */
const LAST_DAY = 24_106;

/** The elements that are read, but for those of `readers`; all others go as soon as they end. */
const KEPT = new Set(
	`Active ActualFinish ActualStart ActualWork Alias AvailabilityPeriod AvailabilityPeriods AvailableFrom
	AvailableTo AvailableUnits BaseCalendarUID Baseline CalendarUID ConstraintDate ConstraintType Contact
	Cost CostPerUse CreationDate CrossProject CurrencyCode CurrencySymbol DayType DayWorking DaysOfWeek Deadline
	Delay Duration DurationFormat EmailAddress Exception Exceptions ExtendedAttribute ExternalTask FieldID
	FieldName Finish FinishDate FixedCost FixedCostAccrual FromDate FromTime Group HyperlinkAddress HyperlinkSubAddress ID
	IsCostResource IsNull IsSubproject LagFormat LastSaved LevelingDelay LinkLag Manual ManualDuration
	ManualFinish ManualStart MaxUnits Milestone MinutesPerDay Month MonthDay MonthItem MonthPosition Name
	Notes Number OutlineCode OutlineLevel OutlineNumber OvertimeWork PercentComplete Period PredecessorLink
	PredecessorUID Priority Rate Rates RateTable ResourceUID ScheduleFromStart StandardRate Start StartDate
	StatusDate SubprojectName TaskUID TimePeriod Title ToDate ToTime Type UID Units Value WeekDay WeekDays
	Work WorkContour WorkWeek WorkWeeks WorkingTime WorkingTimes`.split(/\s+/),
);

const extras = (list: readonly (readonly [MspExtra, boolean])[]): MspExtra[] =>
	list.flatMap(([kind, has]) => (has ? [kind] : []));

/** The elapsed formats are the even ones: 4 to 12 and 20, and 36 to 44 and 52 for estimated ones. */
const isElapsed = (format: number): boolean =>
	format % 2 === 0 && ((format & 31) === 20 || ((format & 31) >= 4 && (format & 31) <= 12));

function readLink(node: XmlNode): MspLink {
	const f = new Fields(node);
	const lag = f.number('LinkLag') ?? 0;
	const format = f.int('LagFormat') ?? 7;
	const percent = [19, 20, 51, 52].includes(format);
	return {
		uid: f.int('PredecessorUID'),
		type: LINKS[f.int('Type') ?? 1] ?? 'fs',
		lag: percent ? lag : lag / 10,
		percent,
		elapsed: isElapsed(format),
		crossProject: f.flag('CrossProject'),
	};
}

const fieldIds = (f: Fields): number[] =>
	[...f.all('ExtendedAttribute'), ...f.all('OutlineCode')].flatMap(
		(n) => new Fields(n).int('FieldID') ?? [],
	);

function readTask(f: Fields): MspTask {
	const format = f.int('DurationFormat') ?? 7;
	const manual = f.flag('Manual');
	const own = <T>(value: T | null, other: T | null): T | null =>
		manual ? (value ?? other) : other;
	const outline = f.text('OutlineNumber').trim();
	const calendar = f.int('CalendarUID');
	const level = f.int('OutlineLevel') ?? (outline === '0' ? 0 : outline.split('.').length);
	const uid = f.int('UID');
	const actual = [f.date('ActualStart'), f.date('ActualFinish')] as const;
	const fixedCost = (f.number('FixedCost') ?? 0) / 100;
	const when = ({ 1: 'start', 2: 'end' } as const)[f.int('FixedCostAccrual') ?? 3] ?? 'spread';
	return {
		uid,
		id: f.int('ID'),
		name: f.text('Name'),
		// TaskJuggler's own export has its first tasks on level 0 too.
		whole: level === 0 && (uid === 0 || outline === '0'),
		level,
		isNull: f.flag('IsNull'),
		active: f.flag('Active', true),
		external: f.flag('ExternalTask'),
		subproject: f.flag('IsSubproject') || f.text('SubprojectName').trim() !== '',
		milestone: f.flag('Milestone'),
		fixedDuration: f.int('Type') === 1,
		manual,
		start: own(f.date('ManualStart'), f.date('Start')),
		finish: own(f.date('ManualFinish'), f.date('Finish')),
		duration: own(f.minutes('ManualDuration'), f.minutes('Duration')),
		elapsed: isElapsed(format),
		work: f.minutes('Work'),
		constraint: f.int('ConstraintType') ?? 0,
		constraintDate: f.date('ConstraintDate'),
		deadline: f.date('Deadline'),
		priority: f.number('Priority'),
		percent: f.number('PercentComplete'),
		actual:
			actual[0] === null && actual[1] === null
				? null
				: { start: actual[0], finish: actual[1], work: f.minutes('ActualWork') },
		notes: f.text('Notes'),
		fixedCost: fixedCost > 0 ? { amount: fixedCost, when } : null,
		calendarUid: calendar !== null && calendar >= 0 ? calendar : null,
		links: f.all('PredecessorLink').map(readLink),
		baselines: f.all('Baseline').map((n) => {
			const b = new Fields(n);
			const cost = b.number('Cost');
			return {
				number: b.int('Number') ?? 0,
				start: b.date('Start'),
				finish: b.date('Finish'),
				cost: cost === null ? null : cost / 100,
			};
		}),
		extras: extras([
			['contact', f.text('Contact').trim() !== ''],
			['cost', fixedCost < 0],
			['hyperlink', (f.text('HyperlinkAddress') + f.text('HyperlinkSubAddress')).trim() !== ''],
			['leveling-delay', (f.number('LevelingDelay') ?? 0) !== 0],
		]),
		fields: fieldIds(f),
	};
}

const least = (list: readonly number[]): number | null =>
	list.length === 0 ? null : list.reduce((a, b) => Math.min(a, b));

function readResource(f: Fields): MspResource {
	const type = f.int('Type') ?? 1;
	// `Rates` holds the five tables with a line for each change; one line each says nothing more.
	const rates = f.all('Rate', 'Rates').map((n) => new Fields(n).text('RateTable').trim());
	const periods = f.all('AvailabilityPeriod', 'AvailabilityPeriods').map((n) => new Fields(n));
	const from = periods.map((p) => p.date('AvailableFrom')).filter((t) => t !== null);
	const until = periods.map((p) => p.date('AvailableTo')).filter((t) => t !== null);
	const now = f.number('MaxUnits');
	return {
		uid: f.int('UID'),
		id: f.int('ID'),
		name: f.text('Name'),
		isNull: f.flag('IsNull'),
		kind: f.flag('IsCostResource') || type === 2 ? 'cost' : type === 0 ? 'material' : 'work',
		email: f.text('EmailAddress').trim(),
		rate: f.number('StandardRate'),
		maxUnits:
			now !== null && now > 0
				? now
				: (periods.map((p) => p.number('AvailableUnits')).find((u) => (u ?? 0) > 0) ?? now),
		from: from.length === periods.length ? least(from) : null,
		calendarUid: f.int('CalendarUID'),
		extras: extras([
			['person-notes', f.text('Notes').trim() !== ''],
			['person-group', f.text('Group').trim() !== ''],
			['rates', new Set(rates).size < rates.length || (f.number('CostPerUse') ?? 0) !== 0],
			// Project writes the end of 2049 for no end.
			['availability', periods.length > 1 || until.some((t) => dayOf(t) < LAST_DAY)],
		]),
		fields: fieldIds(f),
	};
}

const uid = (n: number | null): number | null => (n !== null && n >= 0 ? n : null);

/** The calendars' reader; it counts what they cost. */
function calendarReader(): { read: (f: Fields) => MspCalendar; lost: () => number } {
	let [days, count, lost] = [0, 0, 0];
	const exceptions = (nodes: readonly XmlNode[], repeating: boolean): MspException[] => {
		const out: MspException[] = [];
		for (const node of nodes) {
			const f = new Fields(node);
			const period = f.child('TimePeriod');
			const p = period && new Fields(period);
			const start = p?.date('FromDate') ?? null;
			if (start === null) continue;
			const from = Math.max(0, dayOf(start));
			// The last day is written as 23:59 of it; at 00:00 it counts too.
			const to = Math.min(LAST_DAY, dayOf(p?.date('ToDate') ?? start));
			if (to < from) continue;
			if (days > MAX_DAYS || count >= MAX_EXCEPTIONS) {
				lost++;
				continue;
			}
			const found = repeating ? repeats(f, from, to) : { days: [[from, to] as const], cost: 1 };
			const [name, hours] = [f.text('Name').trim(), hoursOf(f)];
			days += found.cost;
			count += found.days.length;
			for (const [a, b] of found.days) out.push({ name, from: a, to: b, hours });
		}
		let end = -1;
		return out
			.sort((a, b) => a.from - b.from)
			.flatMap((e) => {
				const from = Math.max(e.from, end + 1);
				end = Math.max(end, e.to);
				return from <= e.to ? [{ ...e, from }] : [];
			});
	};
	return {
		lost: () => lost,
		read: (f) => {
			const week: MspCalendar['week'][number][] = Array.from({ length: 7 }, () => null);
			const old: XmlNode[] = [];
			for (const node of f.all('WeekDay', 'WeekDays')) {
				const d = new Fields(node);
				const type = d.int('DayType');
				if (type === 0) old.push(node);
				else if (type !== null && type >= 1 && type <= 7) week[type - 1] = hoursOf(d);
			}
			// Project writes each exception twice, for 2003 as days of type 0. The newer form has the names.
			const own = f.all('Exception', 'Exceptions');
			return {
				uid: f.int('UID'),
				name: f.text('Name').trim(),
				baseUid: uid(f.int('BaseCalendarUID')),
				week,
				exceptions: own.length > 0 ? exceptions(own, true) : exceptions(old, false),
				workWeeks: f.all('WorkWeek', 'WorkWeeks').length > 0,
			};
		},
	};
}

/** The work by the day of the assignment being read: types 1 (remaining) and 2 (actual). */
function phasedReader(): { add: (f: Fields) => void; take: () => [number | null, [Wall, Wall][]] } {
	let sum: number | null = null;
	let gaps: [Wall, Wall][] = [];
	let gap: [Wall, Wall] | null = null;
	return {
		add: (f) => {
			const type = f.int('Type');
			if (type !== 1 && type !== 2) return;
			const value = f.minutes('Value');
			if (value === null) return;
			if (value > 0) {
				if (gap && sum !== null && gaps.length < 20) gaps.push(gap);
				gap = null;
				sum = (sum ?? 0) + value;
				return;
			}
			const [from, to] = [f.date('Start'), f.date('Finish')];
			if (from !== null && to !== null && sum !== null) gap = [gap?.[0] ?? from, to];
		},
		take: () => {
			const out: [number | null, [Wall, Wall][]] = [sum, gaps];
			[sum, gaps, gap] = [null, [], null];
			return out;
		},
	};
}

/** Whether the plan will have the task. */
export const isTaken = (t: MspTask): boolean => !t.isNull && !t.whole && t.active && !t.external;

export function readProject(bytes: Uint8Array): ReadResult {
	if (MPP.every((b, i) => bytes[i] === b)) return { ok: false, reason: 'mpp' };
	const text = decodeXml(bytes);
	if (text === null) return { ok: false, reason: 'not-xml' };
	if (/^[\s\0\ufeff]*$/.test(text)) return { ok: false, reason: 'empty' };

	const calendars: MspCalendar[] = [];
	const tasks: MspTask[] = [];
	const resources: MspResource[] = [];
	const assignments: MspAssignment[] = [];
	const fieldNames = new Map<number, string>();
	const days = calendarReader();
	const phased = phasedReader();
	let top: Fields | null = null;
	let known = false;
	const readers: Readonly<Record<string, (f: Fields) => void>> = {
		'Calendars/Calendar': (f) => void calendars.push(days.read(f)),
		'Tasks/Task': (f) => void tasks.push(readTask(f)),
		'Resources/Resource': (f) => void resources.push(readResource(f)),
		'Assignment/TimephasedData': (f) => phased.add(f),
		'Baseline/TimephasedData': () => {},
		'Task/TimephasedData': () => {},
		'Resource/TimephasedData': () => {},
		'Assignments/Assignment': (f) => {
			const [sum, gaps] = phased.take();
			const contour = f.int('WorkContour') ?? 0;
			assignments.push({
				taskUid: f.int('TaskUID'),
				resourceUid: uid(f.int('ResourceUID')),
				units: f.number('Units'),
				work: f.minutes('Work') ?? sum,
				overtime: (f.minutes('OvertimeWork') ?? 0) > 0,
				// 0 is flat, and 8 is spread by hand, which Project writes for any it did not spread itself.
				contour: contour > 0 && contour < 8,
				delay: (f.number('Delay') ?? 0) !== 0 || (f.number('LevelingDelay') ?? 0) !== 0,
				notes: f.text('Notes').trim() !== '',
				gaps,
				fields: fieldIds(f),
			});
		},
		'ExtendedAttributes/ExtendedAttribute': (f) => {
			const id = f.int('FieldID');
			const name = f.text('Alias').trim() || f.text('FieldName').trim();
			if (id !== null && name !== '') fieldNames.set(id, name);
		},
	};
	const end = walkXml(text, {
		root: (name, namespace) => {
			known = name === 'Project' && namespace === NAMESPACE;
			return name === 'Project' && (known || namespace === '');
		},
		leave: (node, parent) => {
			if (!parent) top = new Fields(node);
			const read = parent && readers[`${parent.name}/${node.name}`];
			read?.(new Fields(node));
			return !!read || (parent !== null && !KEPT.has(node.name));
		},
	});
	if (end === 'stopped') return { ok: false, reason: 'not-project' };
	if (end !== 'ok' || !top) return { ok: false, reason: end === 'cut-off' ? 'cut-off' : 'not-xml' };
	const f: Fields = top;
	if (!known && tasks.length === 0) return { ok: false, reason: 'not-project' };
	if (!tasks.some(isTaken)) return { ok: false, reason: 'empty' };
	const root = tasks.find((t) => t.whole);
	const project: MspProject = {
		title:
			f.text('Title').trim() ||
			root?.name.trim() ||
			f
				.text('Name')
				.trim()
				.replace(/\.(xml|mpp|mpt)$/i, ''),
		notes: (root?.notes ?? '').trim() !== '',
		start: f.date('StartDate'),
		finish: f.date('FinishDate'),
		status: f.date('StatusDate'),
		saved: f.date('LastSaved') ?? f.date('CreationDate'),
		fromFinish: !f.flag('ScheduleFromStart', true),
		minutesPerDay: f.number('MinutesPerDay'),
		currency: f.text('CurrencyCode').trim() || f.text('CurrencySymbol').trim(),
		calendarUid: f.int('CalendarUID'),
		calendars,
		tasks,
		resources,
		assignments,
		fieldNames,
		lostExceptions: days.lost(),
	};
	return { ok: true, project };
}
