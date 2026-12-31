// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The names of the edits whose handlers load with a view (`LateIntent`), for the undo button and the
 * history. The others are in strings.ts, in the first load; both are read by `labelOf` (history-steps.ts).
 */
import type { LateIntent } from './strings';

export const lateEditNames = {
	batch: 'several changes',
	setWorkingHours: 'set working hours',
	addLeave: 'add leave',
	updateLeave: 'change leave',
	removeLeave: 'remove leave',
	clearLeave: 'clear leave',
	moveToFile: 'move to file',
	gapToTask: 'convert gap to task',
	addBooking: 'record work',
	removeBooking: 'remove recorded work',
	addScenario: 'add scenario',
	renameScenario: 'rename scenario',
	deleteScenario: 'delete scenario',
	setBaseline: 'set baseline',
	renameBaseline: 'rename baseline',
	deleteBaseline: 'delete baseline',
	setAllocation: 'change allocation',
	setLimit: 'change limit',
	addShift: 'add shift',
	assignShift: 'assign shift',
	removeShift: 'remove shift',
	setLinkEnds: 'change link type',
	replacePerson: 'replace person',
	setResourceFlag: 'set flag',
	addStatusNote: 'add status',
	setStatusNote: 'change status',
	removeStatusNote: 'remove status',
	freeze: 'freeze',
	unfreeze: 'unfreeze',
	clearBookings: 'clear recorded work',
	setUpCosts: 'turn on costs',
	turnOffCosts: 'turn off costs',
	setDefaultRate: 'set default rate',
	setFixedCost: 'set fixed cost',
	setPayment: 'set payment',
	setTaskAccount: 'set account',
	addAccount: 'add account',
	addReport: 'add report',
} as const satisfies Record<LateIntent, string>;
