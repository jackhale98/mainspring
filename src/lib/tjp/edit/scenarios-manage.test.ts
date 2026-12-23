// SPDX-License-Identifier: GPL-2.0-or-later
// renameScenario and deleteScenario (scenarios-manage.ts): the text after, and what is refused where.
// scenarios-manage.engine.test.ts schedules such plans.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import './bookings';
import './scenarios-manage';
import { setup, textsAfter } from './testing';
import type { EditIntent, EditOptions } from './types';

type Files = string | Record<string, string>;
const del = (id = 'late'): EditIntent => ({ type: 'deleteScenario', id });
const rename = (name: string, id = 'late'): EditIntent => ({ type: 'renameScenario', id, name });
const head = (body: string): string => `project p "P" 2026-01-05 +3m {\n${body}}\n`;
const NESTED = '  scenario plan "Plan" { scenario actual "Actual" { scenario late "Late" } }\n';
const TWO = '  scenario plan "Plan" { scenario late "Late" }\n';
const ONE = '  scenario plan "Plan"\n';
const R = 'resource r "R"\n';

function run(files: Files, intent: EditIntent, opts: EditOptions = {}) {
	const s = setup(files);
	return { s, r: applyIntent(s.snap, s.index, intent, opts) };
}
const after = (files: Files, intent = del()): Record<string, string> => {
	const { s, r } = run(files, intent);
	return textsAfter(s.snap, r);
};
const text = (plan: string, intent?: EditIntent): string =>
	after(plan, intent)['plan.tjp'] as string;
/** The reason, and the text at the places it is about. */
function why(files: Files, intent = del()): [string, ...string[]] {
	const { s, r } = run(files, intent);
	if (r.status !== 'refused') return [r.status];
	return [r.reason, ...r.at.map((a) => s.file(a.file).text.sliceString(a.from, a.to))];
}

describe('renameScenario', () => {
	it('changes the name only, escaped, in the quotes it has', () => {
		const plan = head(
			'  scenario plan "Plan" {\n    scenario late \'Late\' { active yes } # x\n  }\n',
		);
		expect(text(plan, rename('What if'))).toBe(plan.replace('Late', 'What if'));
		expect(text(plan, rename('Base "1"', 'plan'))).toBe(plan.replace('Plan"', 'Base \\"1\\""'));
		expect(run(plan, rename('Late')).r).toEqual({ status: 'noop', reason: 'already-set' });
	});
	it('also in a file included in the header', () => {
		const files = { 'plan.tjp': head('  include "h.tji"\n'), 'h.tji': TWO };
		expect(after(files, rename('New'))).toEqual({ ...files, 'h.tji': TWO.replace('Late', 'New') });
	});
	it('is refused for no name, an unsafe one, and one that is not there to change', () => {
		expect(why(head(TWO), rename(' '))[0]).toBe('invalid-value');
		expect(why(head(TWO), rename('${x}'))[0]).toBe('unsafe-text');
		expect(why(head(TWO), rename('New', 'nowhere'))[0]).toBe('unknown-target');
		// TaskJuggler's own `plan`, which nothing declares.
		expect(why(head(''), rename('New', 'plan'))[0]).toBe('unknown-target');
	});
	it('is refused where a macro writes the name or the declaration', () => {
		const m = 'macro x [late]\n';
		expect(why(m + head(TWO.replace('"Late"', '"${x}"')), rename('New'))[0]).toBe('text-only');
		expect(why(m + head(TWO.replace('scenario late', 'scenario ${x}')), rename('New'))[0]).toBe(
			'text-only',
		);
	});
});

describe('deleteScenario', () => {
	it.each([
		['on one line', TWO, ONE],
		[
			'on lines',
			'  scenario plan "Plan" { # top\n    scenario late "Late"\n  }\n',
			'  scenario plan "Plan" # top\n',
		],
		[
			'with options of its own',
			'  scenario plan "Plan" {\n    scenario late "Late" { active no }\n    scenario b "B"\n  }\n',
			'  scenario plan "Plan" {\n    scenario b "B"\n  }\n',
		],
		['below another', NESTED, '  scenario plan "Plan" { scenario actual "Actual" }\n'],
		[
			'from a body with something else',
			'  scenario plan "Plan" { active yes scenario late "Late" }\n',
			'  scenario plan "Plan" { active yes }\n',
		],
		[
			'from a body with a comment of its own',
			'  scenario plan "Plan" {\n    # what if\n    scenario late "Late"\n  }\n',
			'  scenario plan "Plan" {\n    # what if\n  }\n',
		],
	])('the declaration %s', (_n, before, then) => {
		expect(text(head(before))).toBe(head(then));
	});

	it('takes its values away wherever they are', () => {
		const files = {
			'plan.tjp': `${head(`  include "h.tji"\n  extend task { text Foo "F" { scenariospecific } }\n`)}include "t.tji"\n`,
			'h.tji': TWO,
			't.tji': `account c "C" {
  late:credits 2026-01-06 "x" 5.0
}
shift s "S" { workinghours mon-fri off late:workinghours mon 9:00-12:00 }
resource r "R" {
  efficiency 1.0
  late:efficiency 0.5
  late:limits { dailymax 4h }
}
task a "A" {
  effort 3d
  late:effort 5d # guess
  allocate r late:Foo "x"
  milestone
  late: # apart
    priority 700
  task b "B" { late:complete 50 }
  task c "C"
}
supplement task a.b { late:booking r 2026-01-05 +1d { sloppy 2 } }
supplement resource r {
  late:booking a.b 2026-01-06 +1d
}
`,
		};
		expect(after(files)).toEqual({
			...files,
			'h.tji': ONE,
			't.tji': `account c "C" {
}
shift s "S" { workinghours mon-fri off }
resource r "R" {
  efficiency 1.0
}
task a "A" {
  effort 3d
  # guess
  allocate r
  milestone
  task b "B"
  task c "C"
}
supplement task a.b { }
supplement resource r {
}
`,
		});
	});

	it('out of a list of scenarios, not the last one', () => {
		const report = (list: string): string => `${head(TWO)}taskreport "x" {\n  ${list}\n}\n`;
		const then = (list: string): string => `${head(ONE)}taskreport "x" {\n  ${list}\n}\n`;
		expect(text(report('scenarios plan, late'))).toBe(then('scenarios plan'));
		expect(text(report('scenarios late, plan'))).toBe(then('scenarios plan'));
		expect(why(report('scenarios late'))).toEqual(['unfixable-reference', 'scenarios late']);
	});

	it.each([
		'hidetask late.end > 2026-02-01',
		'hidetask ~(isvalid(late.start) & b)',
		'hidetask isactive(late)',
		'hideresource ~isdutyof_(b, late)',
		'sorttasks late.start.up, id.up',
		'purge late:limits',
	])('is refused for a use in a report or a body: %s', (use) => {
		expect(why(`${head(TWO)}taskreport "x" {\n  ${use}\n}\n`)).toEqual([
			'unfixable-reference',
			use.replace(' limits', ''),
		]);
	});
	it('is refused for a prefix the tree has in the statement before', () => {
		const at = (body: string): string[] =>
			why(`${head(TWO)}task a "A" {\n  ${body} late: # x\n  priority 700\n}\n`);
		expect(at('late:shifts s 2026-02-01 +1w')).toEqual(['unfixable-reference', 'late:']);
		expect(at('shifts s 2026-02-01 +1w')[0]).toBe('unfixable-reference');
		expect(at('effort 3d')).toEqual(['edit']);
	});
	it('is refused for other uses', () => {
		const at = (s: string): string[] => why(head(TWO) + s);
		expect(at('icalreport "x" { scenario late }\n')[1]).toBe('scenario late');
		expect(at('task a "A" { fail late.end > 2026-02-01 }\n')[1]).toBe('fail late.end > 2026-02-01');
		expect(at('textreport "x" { header "<-query scenario=\\"late\\"->" }\n')[0]).toBe(
			'unfixable-reference',
		);
		expect(at('task a "A" {\n  note -8<-\n  <-query scenario="late"->\n  ->8-\n}\n')[0]).toBe(
			'unfixable-reference',
		);
	});
	it('is not for something else of that name, or in a file the plan does not read', () => {
		const rest = `flags late
task late "late" { flags late note "scenario of late" task sub "S" { duration 1d } }
task b "B" { duration 1d depends late.sub # late:effort
}
taskreport "late" { taskroot late.sub hidetask late | (late & isdependencyof(late.sub, plan, 1)) }
`;
		const files = { 'plan.tjp': head(TWO) + rest, 'other.tji': 'task x "X" { late:effort 1d }\n' };
		expect(after(files)).toEqual({ ...files, 'plan.tjp': head(ONE) + rest });
	});

	it.each([
		['the top one', head(TWO), 'plan', 'unsupported-form'],
		['the top one, undeclared', head(''), 'plan', 'unsupported-form'],
		['one that is not there', head(TWO), 'nowhere', 'unknown-target'],
		['one with others below', head(NESTED), 'actual', 'inherited'],
		['the tracking one', head(`${TWO}  trackingscenario late\n`), 'late', 'conflicting-attribute'],
	])('is refused for %s', (_n, plan, id, reason) => {
		expect(why(plan, del(id))[0]).toBe(reason);
	});

	it('is refused where the one above would take the recorded work of the tracking one', () => {
		const work = 'task a "A" { effort 3d allocate r booking r 2026-01-05 +1d { sloppy 2 } }\n';
		const plan = `${head(`${NESTED}  trackingscenario plan\n`)}${R}${work}`;
		expect(why(plan)).toEqual(['inherits-bookings', 'trackingscenario plan']);
		// Not with another one below it, nor without work, nor directly below the tracking one.
		const beside = plan.replace('scenario late "Late"', '$& scenario b "B"');
		expect(why(beside)).toEqual(['edit']);
		expect(why(plan.replace(work, ''))).toEqual(['edit']);
		expect(why(plan.replace('trackingscenario plan', 'trackingscenario actual'))).toEqual(['edit']);
	});

	it('is refused where a value of it stopped what a later one says for the plan', () => {
		const at = (body: string): string[] => why(`${head(TWO)}${R}task a "A" { ${body} }\n`);
		expect(
			at('scheduling alap late:start 2026-01-13 start 2026-01-07 effort 2d allocate r'),
		).toEqual(['reading-order', 'late:start 2026-01-13']);
		expect(at('late:effort 3d effort 2d allocate r')[0]).toBe('reading-order');
		// A later one that does nothing more than set its value.
		expect(at('late:complete 20 complete 50 effort 2d allocate r')).toEqual(['edit']);
		expect(at('effort 2d late:effort 3d allocate r')).toEqual(['edit']);
	});

	it('is refused where a macro may hold what a value of it stopped', () => {
		const at = (macro: string, body: string, more = ''): string[] =>
			why(`macro x [ ${macro} ]\n${head(TWO)}${R}task a "A" {\n${body}\n}\n${more}`);
		const late = '  late:duration 3d\n';
		expect(at('duration 2d priority 600', `${late}  \${x}`)).toEqual(['macro-in-body', '${x}']);
		expect(at('duration 2d', late, 'supplement task a {\n  ${x}\n}\n')[0]).toBe('macro-in-body');
		// Read before it, or with nothing that a size or a date stops.
		expect(at('duration 2d', `  \${x}\n${late}`)).toEqual(['edit']);
		expect(at('priority 600', `${late}  \${x}`)).toEqual(['edit']);
		expect(at('duration 2d', '  late:priority 300\n  ${x}')).toEqual(['edit']);
	});

	it('takes it out of a list that names it twice', () => {
		const plan = `${head(TWO)}task a "A" { duration 1d }\n`;
		const report = (list: string): string => `${plan}taskreport q "q" { scenarios ${list} }\n`;
		expect(text(report('plan, late, late'))).toContain('scenarios plan }');
		expect(text(report('late, plan, late'))).toContain('scenarios plan }');
	});

	it.each([
		['the prefix', 'macro x [late]\n', '${x}:effort 5d'],
		['the prefix with its colon', 'macro x [late:]\n', '${x}effort 5d'],
		['the prefix from its argument', 'macro x [$(1):priority 5]\n', '${x late}'],
		['what is behind it', 'macro x [effort 5d]\n', 'late:${x}'],
		['the value', 'macro x [5d]\n', 'late:effort ${x}'],
		['a statement', 'macro x [\n  late:effort 5d\n]\n', '${x}'],
		['a query', 'macro x ["<-query scenario=\\"late\\"->"]\n', 'note ${x}'],
	])('is refused where a macro writes %s', (_n, def, use) => {
		expect(why(`${def}${head(TWO)}${R}task a "A" { effort 3d allocate r\n  ${use}\n}\n`)[0]).toBe(
			'text-only',
		);
	});
	it('is refused where a macro may declare a scenario or names a file', () => {
		expect(why(`macro x [scenario b "B"]\n${head(`${TWO}  \${x}\n`)}`)[0]).toBe('macro-in-body');
		expect(why(`macro x [b.tji]\n${head(TWO)}include "\${x}"\n`)[0]).toBe('text-only');
	});
	it('is not for a macro with that word in a comment or a text', () => {
		const m = 'macro x [\n  note "too late" # late\n]\n';
		expect(text(`${m}${head(TWO)}task a "A" { \${x} }\n`)).toBe(
			`${m}${head(ONE)}task a "A" { \${x} }\n`,
		);
	});
	it('keeps the braces of an empty body before a macro call', () => {
		const m = 'macro x [{ duration 1d }]\n';
		const plan = `${m}${head(TWO)}task a "A" { late:complete 5 }\n\${x}\n`;
		expect(text(plan)).toBe(`${m}${head(ONE)}task a "A" { }\n\${x}\n`);
	});

	it('is refused where it is in a file read twice, unless that is confirmed', () => {
		const files = {
			'plan.tjp': `${head(TWO)}task g "G"\ntask h "H"\ninclude "t.tji" { taskprefix g }\ninclude "t.tji" { taskprefix h }\n`,
			't.tji': 'task a "A" {\n  duration 1d\n  late:duration 2d\n}\n',
		};
		expect(run(files, del()).r).toMatchObject({
			reason: 'shared-declaration',
			affects: ['g.a', 'h.a'],
		});
		const { s, r } = run(files, del(), { confirmShared: true });
		expect(textsAfter(s.snap, r)['t.tji']).toBe('task a "A" {\n  duration 1d\n}\n');
	});
	it('is refused for a line with an error and its name', () => {
		expect(why(`${head(TWO)}task a "A" {\n  efort 5d late:effort 5d\n}\n`)[0]).toBe('syntax-error');
	});
});

describe('addScenario, edits in it, and deleteScenario', () => {
	const add: EditIntent = { type: 'addScenario', id: 'late', name: 'Late', parent: 'plan' };
	const set = (
		task: string,
		attr: 'complete' | 'duration' | 'start',
		value: string,
	): EditIntent => ({
		type: 'setAttr',
		task,
		attr,
		value,
		scenario: 'late',
	});
	const steps = (plan: string, intents: readonly EditIntent[]): string =>
		intents.reduce((t, i) => text(t, i), plan);
	const EDITS = [
		add,
		set('a', 'complete', '50'),
		set('b', 'duration', '3d'),
		set('b', 'start', '2026-01-12'),
		set('c', 'complete', '20'),
		set('d', 'complete', '10'),
	];
	const TASKS = `task a "A"
task b "B" { duration 1d } # one
task c "C" # two
task d "D" { task e "E" }
`;
	it.each([
		['declared on one line', ONE, ONE],
		['declared with a comment', '  scenario plan "Plan" # top\n', '  scenario plan "Plan" # top\n'],
		['beside another', TWO.replace('late', 'b'), TWO.replace('late', 'b')],
		// The top declaration it got stays: nothing says who wrote it.
		['without one', '', ONE],
	])('give the text back: a plan %s', (_n, before, then) => {
		const full = steps(head(before) + TASKS, EDITS);
		expect(full).toContain('late:start 2026-01-12');
		expect(text(full).replace(/\t/g, '  ')).toBe(head(then) + TASKS);
	});
	it('with recorded work, and Windows line ends', () => {
		const work = 'booking r 2026-01-05 +1d { sloppy 2 }';
		const plan =
			`${head(ONE)}${R}task a "A" {\n  effort 3d\n  allocate r\n  ${work}\n}\ntask b "B"\n`
				.split('\n')
				.join('\r\n');
		const full = steps(plan, [add, set('b', 'complete', '5')]);
		expect(full).toContain(`  late:${work}\r\n`);
		expect(text(full)).toBe(plan);
	});
});
