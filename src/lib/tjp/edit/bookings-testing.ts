// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Plans whose bookings TaskJuggler refuses, for bookings.test.ts (the edit refuses first) and
 * bookings.engine.test.ts (the engine refuses the line written by hand, with the message named).
 */
import type { IntentOf, RefusalReason } from './types';

type Add = IntentOf<'addBooking'>;

/** `addBooking` of two days of Ana's on `a`, with changes. */
export const record = (more: Partial<Add>): Add => ({
	type: 'addBooking',
	task: 'a',
	resource: 'ana',
	start: '2026-01-05',
	end: '2026-01-07',
	scenario: null,
	...more,
});

const project = (more = ''): string =>
	[
		'project p "P" 2026-01-05 +3m {',
		'  timezone "UTC"',
		'  scenario plan "Plan" { scenario actual "Actual" { scenario late "Late" } }',
		...(more ? [`  ${more}`] : []),
		'  now 2026-01-14',
		'}',
		'',
	].join('\n');
const PEOPLE =
	'resource ana "Ana"\nresource bob "Bob"\nresource team "Team" { resource cy "Cy" }\n';

/** A plan with a status date and three nested scenarios, without tasks. */
export const HEAD = project() + PEOPLE;

export interface RefusedCase {
	readonly name: string;
	readonly reason: RefusalReason;
	readonly files: string;
	readonly intent?: Partial<Add>;
	/**
	 * What TaskJuggler says to the booking written anyway; null where it says nothing (the days end
	 * after `now` but it schedules).
	 */
	readonly says: string | null;
}

/** Where the engine test writes the booking. */
export const HERE = '/* here */';
const EFFORT = 'effort 5d allocate ana';
const on = (body: string, rest = '', head = HEAD): string =>
	`${head}task a "A" { ${body} ${HERE} }\n${rest}`;
const c = (
	name: string,
	reason: RefusalReason,
	says: string | null,
	files: string,
	intent?: Partial<Add>,
): RefusedCase => ({ name, reason, says, files, ...(intent ? { intent } : {}) });

/** A record in the tracking scenario that only the scenario below it, which inherits it, refuses. */
const below = (name: string, reason: RefusalReason, says: string, body: string): RefusedCase =>
	c(name, reason, says, on(body, '', project('trackingscenario actual') + PEOPLE), {
		scenario: 'actual',
	});
const inGroup = (
	name: string,
	dates: string,
	says: string,
	intent: Partial<Add> = {},
): RefusedCase =>
	c(
		name,
		'booking-outside-group',
		says,
		`${HEAD}task g "G" { ${dates} task a "A" { ${EFFORT} ${HERE} } }\n`,
		{ task: 'g.a', ...intent },
	);

export const REFUSED: readonly RefusedCase[] = [
	c('a group', 'booking-group', 'booking_group', on(EFFORT), { resource: 'team' }),
	c(
		'a person who gets members later',
		'booking-group',
		'booking_resource_not_leaf',
		on(EFFORT, 'supplement resource ana { resource kid "Kid" }\n'),
	),
	c(
		'a person declared after the task',
		'booking-person-later',
		'resource_id_expected',
		on('duration 5d', 'resource zoe "Zoe"\n'),
		{ resource: 'zoe' },
	),
	c(
		'a task with subtasks',
		'booking-container',
		'booking_no_leaf',
		on('task b "B" { duration 1d }'),
	),
	c(
		'a task with subtasks elsewhere',
		'booking-container',
		'container_booking',
		on('', 'supplement task a { task b "B" { duration 1d } }\n'),
	),
	c('a milestone', 'booking-milestone', 'booking_milestone', on('milestone start 2026-01-05')),
	c('a task with only a start', 'booking-no-end', 'task_underspecified', on('start 2026-01-05')),
	c('an empty task', 'booking-no-end', 'task_underspecified', on('')),
	c(
		'a task that something waits for, without an end',
		'booking-no-end',
		'not_scheduled',
		on('start 2026-01-05 allocate ana', 'task z "Z" { depends a duration 1d }\n'),
	),
	c('planned from its end', 'booking-alap', 'booking_forward_only', on(`${EFFORT} end 2026-02-20`)),
	c(
		'planned from its end by a successor',
		'booking-alap',
		'booking_forward_only',
		on(`${EFFORT} precedes z`, 'task z "Z" { start 2026-02-20 }\n'),
	),
	c(
		'planned from its end by its parent',
		'booking-alap',
		'booking_forward_only',
		`${HEAD}task g "G" { end 2026-02-20 task a "A" { ${EFFORT} ${HERE} } }\n`,
		{ task: 'g.a' },
	),
	c(
		'planned from its end in the scenario',
		'booking-alap',
		'booking_forward_only',
		on(`${EFFORT} actual:end 2026-02-20`),
		{ scenario: 'actual' },
	),
	c(
		'effort done',
		'booking-effort-set',
		'bookings_and_effort',
		on(`start 2026-01-05 ${EFFORT} effortdone 1d`),
	),
	c(
		'effort left',
		'booking-effort-set',
		'bookings_and_effort',
		on(`start 2026-01-05 ${EFFORT} effortleft 1d`),
		{
			scenario: 'actual',
		},
	),
	c(
		'below the tracking scenario',
		'inherits-bookings',
		'no_own_task_booking',
		on(EFFORT, '', project('trackingscenario plan') + PEOPLE),
		{ scenario: 'late' },
	),
	below(
		'its end below the tracking scenario',
		'booking-alap',
		'booking_forward_only',
		`${EFFORT} late:end 2026-02-20`,
	),
	below(
		'effort left below the tracking scenario',
		'booking-effort-set',
		'bookings_and_effort',
		`start 2026-01-05 ${EFFORT} late:effortleft 5d`,
	),
	below(
		'a later start below the tracking scenario',
		'booking-before-start',
		'start_after_end',
		'effort 2d allocate ana late:start 2026-01-12',
	),
	inGroup('before the group', 'period 2026-01-12 - 2026-02-20', 'task_start_in_parent'),
	inGroup(
		'before the group, by its dates',
		'end 2026-02-20 start 2026-01-12',
		'task_start_in_parent',
	),
	inGroup('after the group', 'period 2026-01-05 - 2026-01-10', 'task_end_in_parent', {
		start: '2026-01-12',
		end: '2026-01-14',
	}),
	c(
		'partly recorded on the task',
		'booking-overlap',
		'booking_conflict',
		on(`${EFFORT} booking ana 2026-01-06 - 2026-01-08 { sloppy 2 }`),
	),
	c(
		'recorded on another task',
		'booking-overlap',
		'booking_conflict',
		on(EFFORT, 'task b "B" { duration 9d booking ana 2026-01-06 { sloppy 2 } }\n'),
	),
	c(
		"recorded in the person's body",
		'booking-overlap',
		'booking_conflict',
		on(EFFORT, 'supplement resource ana { booking a 2026-01-06 { sloppy 2 } }\n'),
	),
	c('before the project', 'booking-outside', 'interval_start_in_range', on(EFFORT), {
		start: '2026-01-02',
	}),
	c(
		'after the project',
		'booking-outside',
		'interval_end_in_range',
		on(EFFORT, '', HEAD.replace('+3m', '+1w').replace('2026-01-14', '2026-01-12')),
		{ start: '2026-01-09', end: '2026-01-14' },
	),
	c('off the time steps', 'booking-resolution', 'misaligned_date', on(EFFORT), {
		start: '2026-01-05-09:15',
	}),
	c('a length off the time steps', 'booking-resolution', 'iv_duration_not_aligned', on(EFFORT), {
		end: '+90min',
	}),
	c('an end before the start', 'invalid-value', 'start_before_end', on(EFFORT), {
		end: '2026-01-04',
	}),
	c(
		'all the work, before the task starts',
		'booking-before-start',
		'start_after_end',
		on('effort 2d allocate ana start 2026-01-09'),
	),
	c('days to come', 'booking-future', 'start_after_end', on(EFFORT), {
		start: '2026-01-20',
		end: '2026-01-22',
	}),
	c('a day that is not over', 'booking-future', null, on(EFFORT), {
		start: '2026-01-13',
		end: '2026-01-15',
	}),
];
