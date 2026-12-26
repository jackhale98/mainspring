// SPDX-License-Identifier: GPL-2.0-or-later
//
// reports-plan.mjs - the plans behind "Reports against native reports" (README.md), shared by the
// developer script that records what native TaskJuggler writes (record-reports.mjs) and the test that
// compares the browser engine's reports with it (tests/engine/reports.native.test.ts).
import { createHash } from 'node:crypto';
import { readyText } from '../../src/lib/reports/ready.ts';

/**
 * Every golden plan with reports of its own, and the ready-made ones on plans that show each of their
 * forms: a chart by day, week, month and quarter, another scenario than the first, with costs and
 * without, notes, and 1,225 tasks.
 * @type {{ id: string, ready?: import('../../src/lib/reports/ready.ts').ReadyOptions }[]}
 */
export const REPORT_PLANS = [
	{ id: 'upstream-tutorial', ready: ready({ scenario: 'delayed', costs: true, days: 180 }) },
	{ id: 'upstream-fedora-20' },
	{ id: 'upstream-template' },
	{ id: 'upstream-scrum' },
	{ id: 'upstream-todolist', ready: ready({ days: 1800 }) },
	{ id: 'fedora-res', ready: ready({ first: 'plan', days: 300, tasks: 180 }) },
	{ id: 'syn-20-scale-1000', ready: ready({ days: 500, tasks: 1225 }) },
	{ id: 'syn-29-status-notes', ready: ready({ days: 40 }) },
	{ id: 'syn-31-costs-accounts', ready: ready({ costs: true }) },
];

/** @param {Partial<import('../../src/lib/reports/ready.ts').ReadyOptions>} opts */
function ready(opts) {
	return { scenario: null, first: 'plan', days: 90, tasks: 20, costs: false, ...opts };
}

/** The second file of the run, or null. @param {(typeof REPORT_PLANS)[number]} plan */
export function extraOf(plan) {
	return plan.ready ? readyText(plan.ready) : null;
}

/** What the recording depends on. @param {Record<string, string>} files @param {string | null} extra */
export function planHash(files, extra) {
	return sha(JSON.stringify([Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)), extra]));
}

/**
 * The hash of a report without what differs from run to run: TaskJuggler's object numbers, the time of
 * writing and the folder the plan is in.
 * @param {string} text @param {string} root
 */
export function reportHash(text, root) {
	/** @type {Map<string, string>} */
	const ids = new Map();
	return sha(
		text
			.replaceAll(`${root}/`, '')
			.replace(/\bID\d+\b/g, (id) => {
				if (!ids.has(id)) ids.set(id, `ID-${ids.size}`);
				return ids.get(id) ?? id;
			})
			.replace(/(Created on )\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, '$1')
			.replace(/(Dynamic Report ID: ).*?(?=-->)/g, '$1')
			.replace(/^(DTSTAMP|LAST-MODIFIED):.*$/gm, '$1:')
			.replace(/(<CreationDate>).*?(?=<)/g, '$1'),
	);
}

/** @param {string} text */
function sha(text) {
	return createHash('sha256').update(text).digest('hex').slice(0, 20);
}
