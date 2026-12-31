// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import './deps';
import { applyIntent } from './apply';
import { graphLoops, taskState } from './dep-graph';
import { setup } from './testing';

const HEAD = 'project p "P" 2026-01-05 +2m\n';
const TASKS = 'task a "A" { duration 1d }\ntask g "G" {\n  task b "B" { duration 1d }\n';

/** What `g.c`, with this statement, depends on as the edit API reads it. */
function read(macros: string, statement: string, form: 'depends' | 'precedes' = 'depends') {
	const s = setup(`${HEAD}${macros}${TASKS}  task c "C" { duration 1d ${statement} }\n}\n`);
	return taskState(s.snap, s.index, 'g.c').state[form].map(
		(d) => `${d.target} ${d.onEnd ? 'end' : 'start'}`,
	);
}

describe('dependencies written with a macro', () => {
	it('count for every task the macro names, beside plain ones', () => {
		expect(read('macro D [ a, g.b ]\n', 'depends ${D}')).toEqual(['a end', 'g.b end']);
		expect(read('macro D [ a ]\n', 'depends !b, ${D}')).toEqual(['g.b end', 'a end']);
		expect(read('macro D [ a ]\n', 'precedes ${D}', 'precedes')).toEqual(['a start']);
	});

	it('keep their options, and are read from the task they stand in', () => {
		expect(read('macro D [ !b { onstart }, a { gaplength 2d } ]\n', 'depends ${D}')).toEqual([
			'g.b start',
			'a end',
		]);
	});

	it('take a part of a name, arguments and macros in macros', () => {
		expect(read('macro G [g]\n', 'depends ${G}.b')).toEqual(['g.b end']);
		expect(read('macro D [ g.${1} ]\n', 'depends ${D "b"}')).toEqual(['g.b end']);
		expect(read('macro A [a]\nmacro D [ ${A}, !b ]\n', 'depends ${D}')).toEqual([
			'a end',
			'g.b end',
		]);
	});

	it('use the macro as it is at the call', () => {
		const s = setup(
			`${HEAD}macro D [ a ]\n${TASKS}  task c "C" { duration 1d depends \${D} }\n}\n` +
				'macro D [ g.b ]\ntask e "E" { duration 1d depends ${D} }\n',
		);
		const of = (id: string) => taskState(s.snap, s.index, id).state.depends.map((d) => d.target);
		expect(of('g.c')).toEqual(['a']);
		expect(of('e')).toEqual(['g.b']);
	});

	it('leave out what cannot be known', () => {
		expect(read('', 'depends ${NONE}')).toEqual([]);
		expect(read('macro D [ gone, a ]\n', 'depends ${D}')).toEqual(['a end']);
		expect(read('', 'depends $(TASK)')).toEqual([]);
	});

	it('close a loop: the edit is refused, as TaskJuggler would stop the plan', () => {
		const s = setup(
			`${HEAD}macro D [ b ]\ntask a "A" { duration 1d depends \${D} }\ntask b "B" { duration 1d }\n`,
		);
		expect([...graphLoops(s.snap, s.index).values()][0]?.loop).toBe(false);
		const r = applyIntent(s.snap, s.index, { type: 'addDepends', task: 'b', target: 'a' });
		expect(r).toMatchObject({ status: 'refused', reason: 'cycle' });
	});
});
