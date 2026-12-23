// SPDX-License-Identifier: GPL-2.0-or-later
// addScenario (scenarios.ts): where the declaration goes, and what is refused. scenarios.engine.test.ts
// schedules such plans.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import './scenarios';
import { setup, textsAfter } from './testing';
import type { EditIntent, IntentOf } from './types';

type Files = string | Record<string, string>;
const add = (more: Partial<IntentOf<'addScenario'>> = {}): EditIntent => ({
	type: 'addScenario',
	id: 'actual',
	name: 'Actual',
	parent: 'plan',
	...more,
});
const head = (body: string): string => `project p "P" 2026-01-05 +3m${body}\n`;
const TASK = 'task a "A" { duration 1d }\n';

function run(files: Files, intent = add()) {
	const s = setup(files);
	return { s, r: applyIntent(s.snap, s.index, intent) };
}
const after = (files: Files, intent?: EditIntent): Record<string, string> => {
	const { s, r } = run(files, intent);
	return textsAfter(s.snap, r);
};
const text = (plan: string, intent?: EditIntent): string =>
	after(plan, intent)['plan.tjp'] as string;
const reason = (files: Files, intent?: EditIntent): string => {
	const { r } = run(files, intent);
	return r.status === 'edit' ? 'edit' : r.reason;
};
const BOTH = 'scenario plan "Plan" { scenario actual "Actual" }';

describe('a plan without scenarios', () => {
	it.each([
		['no body', '', ` {\n  ${BOTH}\n}`],
		['at the end', ' {\n  now 2026-01-14\n}', ` {\n  now 2026-01-14\n  ${BOTH}\n}`],
		[
			'before trackingscenario',
			' {\n  now 2026-01-14\n  # who\n  trackingscenario plan\n}',
			` {\n  now 2026-01-14\n  ${BOTH}\n  # who\n  trackingscenario plan\n}`,
		],
	])('%s: declares both', (_n, before, then) => {
		const { index } = setup(head(then) + TASK);
		expect(text(head(before) + TASK).replace(/\n\t/g, '\n  ')).toBe(head(then) + TASK);
		expect(index.scenarios.map((s) => [s.id, s.parent])).toEqual([
			['plan', null],
			['actual', 'plan'],
		]);
	});

	it('goes before the include that holds the trackingscenario', () => {
		const files = {
			'plan.tjp': head(' {\n  include "h.tji"\n  now 2026-01-14\n}') + TASK,
			'h.tji': 'trackingscenario plan\n',
		};
		expect(after(files)).toEqual({
			...files,
			'plan.tjp': head(` {\n  ${BOTH}\n  include "h.tji"\n  now 2026-01-14\n}`) + TASK,
		});
	});

	it('has one, plan', () => {
		expect(reason(head('') + TASK, add({ id: 'plan' }))).toBe('id-collision');
		expect(reason(head('') + TASK, add({ parent: 'base' }))).toBe('unknown-target');
	});
});

describe('a plan with scenarios', () => {
	it.each([
		[
			'a parent without a body',
			'  scenario plan "Plan" # top\n',
			'  scenario plan "Plan" { # top\n    scenario actual "Actual"\n  }\n',
		],
		[
			'beside another, on lines',
			'  scenario plan "Plan" {\n    scenario late "Late" # x\n  }\n',
			'  scenario plan "Plan" {\n    scenario late "Late" # x\n    scenario actual "Actual"\n  }\n',
		],
		[
			'beside another, on one line',
			'  scenario plan "Plan" { scenario late "Late" }\n',
			'  scenario plan "Plan" { scenario late "Late" scenario actual "Actual" }\n',
		],
	])('%s', (_n, before, then) => {
		expect(text(head(` {\n${before}}`) + TASK)).toBe(head(` {\n${then}}`) + TASK);
	});

	it('below another than the top one, and in a file included in the header', () => {
		const files = {
			'plan.tjp': head(' {\n  include "h.tji"\n}') + TASK,
			'h.tji': 'scenario base "Base" { scenario late "Late" }\n',
		};
		expect(after(files, add({ parent: 'late' }))['h.tji']).toBe(
			'scenario base "Base" { scenario late "Late" { scenario actual "Actual" } }\n',
		);
		expect(reason(files, add({ parent: 'plan' }))).toBe('unknown-target');
	});

	it('escapes the name', () => {
		expect(text(head(` {\n  ${BOTH}\n}`), add({ id: 'b', name: 'What "if"' }))).toContain(
			'scenario actual "Actual" scenario b "What \\"if\\""',
		);
	});
});

describe('recorded work', () => {
	const people = 'resource r "R"\n';
	const at = 'booking r 2026-01-05 +1d { sloppy 2 }';
	it('is written for the new scenario too, wherever it is, so that it starts like the plan', () => {
		const plan = `${head('')}${people}task a "A" {\n  effort 3d\n  allocate r\n  ${at}\n}\nsupplement resource r {\n  plan:booking a 2026-01-06 +1d { overtime 1 }\n}\n`;
		const after = text(plan, add());
		expect(after).toContain(`  ${at}\n  actual:${at}\n`);
		expect(after).toContain(
			'  plan:booking a 2026-01-06 +1d { overtime 1 }\n  actual:booking a 2026-01-06 +1d { overtime 1 }\n',
		);
	});
	it('is not where the new scenario takes it from the tracking one', () => {
		const plan = `${head(' {\n  trackingscenario plan\n}')}${people}task a "A" { effort 3d allocate r ${at} }\n`;
		expect(text(plan, add())).not.toContain('actual:booking');
	});
	const why = (before: string, body: string, header = ''): string =>
		reason(`${before}${head(header)}${people}task a "A" { effort 3d allocate r ${body} }\n`, add());
	it('is refused where a macro writes it, since Actual would not start like the plan', () => {
		const work = 'booking r 2026-01-05 +2d { sloppy 2 }';
		for (const [before, body] of [
			[`macro d [${work}]\n`, '${d}'],
			[`macro d [${work}]\nmacro e [\${d}]\n`, '${e}'],
			[`macro d [plan]\n`, `\${d}:${work}`],
			['macro d [$(1)]\n', '${d "booking r 2026-01-05 +2d"}'],
			['', `plan: /* x */ ${work}`],
		] as const)
			expect(why(before, body), body).toBe('text-only');
		// The whole task, and a supplement of it.
		const whole = `macro t [task b "B" { effort 3d allocate r ${work} }]\n`;
		expect(reason(`${whole}${head('')}${people}${TASK}\${t}\n`, add())).toBe('text-only');
		const more = `macro t [supplement task a { ${work} }]\n`;
		expect(reason(`${more}${head('')}${people}${TASK}\${t}\n`, add())).toBe('text-only');
	});
	it('is no reason to refuse a macro that writes none, or a thing named booking', () => {
		expect(why('macro d [priority 600]\n', '${d}')).toBe('edit');
		expect(why('macro d [booking r 2026-01-05 +2d]\n', '')).toBe('edit');
		expect(reason(`${head('')}task booking "booking" { duration 1d }\n`, add())).toBe('edit');
	});
	it('is refused where a macro names the tracking scenario, or the task takes work back', () => {
		const tracked = ' {\n  trackingscenario ${d}\n}';
		expect(why('macro d [plan]\n', at, tracked)).toBe('text-only');
		expect(why('macro d [plan]\n', '', tracked)).toBe('edit');
		expect(why('', `${at} purge booking`)).toBe('unsupported-form');
	});
});

describe('what is refused', () => {
	it.each([
		['an id it has', BOTH, {}, 'id-collision'],
		['no id', BOTH, { id: '1 x' }, 'invalid-value'],
		['no name', BOTH, { id: 'b', name: ' ' }, 'invalid-value'],
		['a name with a macro', BOTH, { id: 'b', name: '${x}' }, 'unsafe-text'],
		['two top scenarios', 'scenario x "X"\n  scenario plan "P"', {}, 'unsupported-form'],
		['a scenario a macro names', 'scenario ${x} "X"', {}, 'text-only'],
	])('%s', (_n, body, more, why) => {
		expect(reason(`macro x [y]\n${head(` {\n  ${body}\n}`)}${TASK}`, add(more))).toBe(why);
	});

	it('a macro in the header, unless it can declare none', () => {
		const plan = (body: string): string => `macro m [${body}]\n${head(' {\n  ${m}\n}')}${TASK}`;
		expect(reason(plan('scenario actual "A"'))).toBe('macro-in-body');
		expect(reason(plan('trackingscenario plan'))).toBe('macro-in-body');
		expect(reason(plan('now 2026-01-14'))).toBe('edit');
	});

	it('one below a scenario that takes its recorded work from the tracking one', () => {
		const plan = (work: string): string =>
			`${head(` {\n  ${BOTH}\n  trackingscenario plan\n}`)}resource r "R"\ntask a "A" { effort 1d allocate r ${work}}\n`;
		const below = add({ id: 'b', parent: 'actual' });
		const booked = plan('booking r 2026-01-05 +1d { sloppy 2 } ');
		expect(reason(booked, below)).toBe('inherits-bookings');
		expect(reason(booked, add({ id: 'b' }))).toBe('edit');
		expect(reason(plan(''), below)).toBe('edit');
	});
});
