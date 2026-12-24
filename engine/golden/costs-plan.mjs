// SPDX-License-Identifier: GPL-2.0-or-later
//
// costs-plan.mjs - the plans and reports behind "Costs against native reports"
// (README.md): pure text work and CSV reading, shared by the developer script that
// records native TaskJuggler's report values (record-costs.mjs) and the test that
// compares the engine's `costs` with them (tests/engine/costs.native.test.ts).
import { createHash } from 'node:crypto';

/** The golden plans compared, with the scenarios their reports show, in report order. */
export const COST_PLANS = [
	{ id: 'syn-31-costs-accounts', scenarios: ['plan', 'slow'] },
	// Large, and without costs of its own: `withCosts` adds them.
	{ id: 'syn-20-scale-1000', scenarios: ['plan'] },
];

/** The reports of one plan: `<name>.csv` in the fixture folder. `people*` come from `peopleCopy`. */
export const REPORTS = ['tasks', 'tasks-to-date', 'accounts', 'accounts-to-date', 'months'];
export const PEOPLE_REPORTS = ['people', 'people-to-date'];

const ACCOUNTS = `
rate 412.5
account spent "Spent" {
  account work "Work"
  account things "Things" {
    credits 2026-04-01 "Deposit" 1250.75
  }
}
account earned "Earned"
balance spent earned
`;

/**
 * _text_ (a plan with one project header, no costs, and one declaration per line, as syn-20 is) with
 * rates, accounts, `balance`, a chargeset on each top-level task, and charges and other chargesets on
 * some of the others.
 */
export function withCosts(text) {
	const header = text.indexOf('\n}\n') + 3;
	let people = 0;
	let tasks = 0;
	const body = text.slice(header).replace(/^( *)(resource|task) \w+ "[^"]*" \{$/gm, (line, pad, kind) => {
		const add = (...lines) => [line, ...lines.map((l) => `${pad}  ${l}`)].join('\n');
		if (kind === 'resource') return people++ % 3 === 0 ? line : add(`rate ${300 + 7.25 * people}`);
		if (pad === '') return add('chargeset work');
		tasks++;
		// A group's chargesets go to its subtasks, which could then not have another of the same accounts.
		if (pad.length < 6) return tasks % 3 === 0 ? add(`charge ${40 + tasks} perweek`) : line;
		if (tasks % 12 === 0) return add(`charge ${100.25 + tasks} onstart`);
		if (tasks % 23 === 0) return add('purge chargeset', 'chargeset things', 'charge 50 perday');
		if (tasks % 31 === 0) return add('chargeset earned', 'charge 5000 onend');
		if (tasks % 37 === 0) return add('purge chargeset', 'chargeset work 30%, things');
		return line;
	});
	return text.slice(0, header) + ACCOUNTS + body;
}

/** A report's id allows no '-'; its name, which is the file's, does. */
const reportId = (name) => name.replaceAll('-', '_');
const FORMAT = 'formats csv currencyformat "-" "" "" "." 5';

/** _text_ with the reports of `REPORTS` at its end. `turnover` shows a month's own amount, not the balance. */
export function withReports(text, scenarios) {
	const shown = `scenarios ${scenarios.join(', ')}`;
	const task = (id, more) =>
		`taskreport ${reportId(id)} "${id}" { ${FORMAT} columns id, scenario, cost, revenue ${shown} hideresource 1 sorttasks id.up ${more} }`;
	const account = (id, columns, more = '') =>
		`accountreport ${reportId(id)} "${id}" { ${FORMAT} columns id, scenario, ${columns} ${shown} ${more} }`;
	return `${text}
${task('tasks', '')}
${task('tasks-to-date', 'end ${now}')}
${account('accounts', 'turnover')}
${account('accounts-to-date', 'turnover', 'end ${now}')}
${account('months', `monthly { celltext 1 "<-query attribute='turnover'->" }`)}
`;
}

/**
 * _text_ for the people's reports. TaskJuggler's `cost` column for a person reads the person's own
 * chargeset, so this copy gives every top-level person or group one, for an account of its own that
 * aggregates resources; the schedule and the other amounts stay. Someone with a chargeset already
 * keeps it. The column then has all of a person's booked time, on tasks without an account too.
 */
export function peopleCopy(text, scenarios) {
	const cost = /^balance (\w+) \w+$/m.exec(text)?.[1];
	const shown = `scenarios ${scenarios.join(', ')}`;
	const report = (id, more) =>
		`resourcereport ${reportId(id)} "${id}" { ${FORMAT} columns id, scenario, cost ${shown} hideresource ~isleaf() sortresources id.up ${more} }`;
	const copy = text
		.replace(
			/^balance .*$/m,
			(line) => `supplement account ${cost} {\n  account all_people "All people" { aggregate resources }\n}\n${line}`,
		)
		.replace(/^resource [^\n]*\{\n[^]*?^\}$/gm, (block) =>
			/\bchargeset\b/.test(block) ? block : block.replace('{', '{\n  chargeset all_people'),
		);
	return `${copy}
${report('people', '')}
${report('people-to-date', 'end ${now}')}
`;
}

/** What a fixture was made from: a plan that changed since needs its reports recorded again. */
export const textHash = (text) => createHash('sha256').update(text).digest('hex');

/**
 * The rows of a report: `{ id, scenario, values }`. A row of the second scenario has an empty id, and
 * the scenario's name is not its id, so rows count through _scenarios_.
 */
export function reportRows(csv, scenarios) {
	const lines = csv.trim().split('\n').slice(1);
	let id = '';
	let n = 0;
	return lines.map((line) => {
		const [first = '', , ...values] = line.split(';').map((c) => c.replace(/^"|"$/g, ''));
		if (first !== '') {
			id = first;
			n = 0;
		}
		const scenario = scenarios[n++];
		if (scenario === undefined) throw new Error(`a row too many for ${id}: ${line}`);
		return { id, scenario, values: values.filter((v) => v !== '').map(Number) };
	});
}
