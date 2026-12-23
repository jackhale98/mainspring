// SPDX-License-Identifier: GPL-2.0-or-later
// replacePerson beyond one task (depth-people-testing.ts has the cases of one): every place in the way is
// named at once, plans of several files, ids under a prefix, and the time a large plan takes.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import { HEADER, PEOPLE } from './depth-testing';
import './replace-person';
import { setup, type Setup } from './testing';
import type { EditResult } from './types';

const task = (id: string, list: string): string =>
	`task ${id} "T" { effort 1d allocate ${list} }\n`;
const run = (s: Setup, from = 'ana', to = 'bo'): EditResult =>
	applyIntent(s.snap, s.index, { type: 'replacePerson', from, to });
/** The reason, and the text of each place. */
function why(s: Setup, r: EditResult): { reason: string; at: string[]; textOnly?: string } {
	if (r.status !== 'refused') throw new Error(r.status);
	return {
		reason: r.reason,
		at: r.at.map((p) => s.file(p.file).text.sliceString(p.from, p.to)),
		...(r.textOnly ? { textOnly: r.textOnly } : {}),
	};
}

describe('replacePerson', () => {
	it('names every place in the way, in reading order, with the reason of the first', () => {
		const s = setup({
			'plan.tjp': `${HEADER}macro who [ana]\nmacro t [task x "X" { effort 1d allocate ana }]\n${PEOPLE}${task('a', 'ana')}include "more.tji"\n${task('b', 'cy, ${who}')}\${t}\n`,
			'more.tji': task('c', 'ana { alternative bo }') + task('d', 'ana'),
		});
		expect(why(s, run(s))).toEqual({
			reason: 'unsupported-form',
			at: ['ana { alternative bo }', 'allocate cy, ${who}', '${t}'],
		});
	});

	it('names each allocation above the declaration of the other', () => {
		const s = setup(
			`${HEADER}${PEOPLE}${task('a', 'ana')}${task('b', 'cy { alternative ana }')}resource zoe "Zoe"\n${task('c', 'ana')}`,
		);
		expect(why(s, run(s, 'ana', 'zoe'))).toEqual({ reason: 'unknown-target', at: ['ana', 'ana'] });
	});

	it('refuses a file that is read twice, wherever it names them', () => {
		const files = {
			'plan.tjp': `${HEADER}${PEOPLE}${task('a', 'ana')}task g "G"\ntask h "H"\ninclude "more.tji" { taskprefix g }\ninclude "more.tji" { taskprefix h }\n`,
			'more.tji': task('b', 'ana') + task('c', 'cy, ana'),
		};
		const s = setup(files);
		const r = run(s);
		expect(why(s, r)).toEqual({ reason: 'shared-declaration', at: ['ana', 'ana'] });
		expect(r).toMatchObject({ affects: expect.arrayContaining(['g.b', 'h.b', 'g.c', 'h.c']) });
		const t = setup({
			...files,
			'more.tji': files['more.tji'] + task('d', 'ana { alternative bo }'),
		});
		expect(why(t, run(t))).toEqual({
			reason: 'unsupported-form',
			at: ['ana', 'ana', 'ana { alternative bo }'],
		});
		const other = setup({ ...files, 'more.tji': task('b', 'cy') });
		expect(run(other).status).toBe('edit');
	});

	it('refuses a task without an id, which the engine names', () => {
		const s = setup(`${HEADER}${PEOPLE}task "No id" { effort 1d allocate ana }\n`);
		expect(why(s, run(s))).toMatchObject({ reason: 'text-only', textOnly: 'auto-id' });
	});

	it('refuses a file with a resourceprefix, where TaskJuggler finds nobody by their id', () => {
		const s = setup({
			'plan.tjp': `${HEADER}resource team "Team"\n${PEOPLE}${task('a', 'ana')}include "work.tji" { resourceprefix team }\n`,
			'work.tji': task('b', 'cy') + task('c', 'cy { alternative ana }'),
		});
		expect(why(s, run(s))).toEqual({
			reason: 'unsupported-form',
			at: ['cy { alternative ana }'],
		});
	});

	it('has nothing to do', () => {
		const s = setup(`${HEADER}${PEOPLE}${task('a', 'bo')}`);
		expect(run(s)).toEqual({ status: 'noop', reason: 'not-present' });
		expect(run(s, 'ana', 'ana')).toEqual({ status: 'noop', reason: 'already-set' });
	});

	it('takes a plan of 2,000 tasks in one pass', () => {
		const group = (i: number): string =>
			`task g${i} "G" {\n${Array.from({ length: 19 }, (_, j) => `  ${task(`t${j}`, j % 3 ? 'ana' : 'cy { alternative ana select order }')}`).join('')}}\n`;
		const s = setup(HEADER + PEOPLE + Array.from({ length: 100 }, (_, i) => group(i)).join(''));
		expect(s.index.tasks.size).toBe(2000);
		const t0 = performance.now();
		const r = run(s);
		const ms = performance.now() - t0;
		console.info(`replacePerson on 2,000 tasks, 1,900 of them theirs: ${ms.toFixed(0)} ms`);
		expect(r.status).toBe('edit');
		expect(ms).toBeLessThan(2000);
	});
});
