// SPDX-License-Identifier: GPL-2.0-or-later
// setAttr and removeAttr in a scenario below the top one (task-attrs-scenario.ts): the text each edit
// gives, and what is refused. scenarios.engine.test.ts schedules the same cases.
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import { applyEdit, applyIntent, undoEdit } from './apply';
import './batch';
import { checkChange } from './scenario-reads';
import { EDITED, HEAD, REFUSED, change, planOf } from './task-attrs-scenario-testing';
import { setup, setupWorkspace, textsAfter } from './testing';
import type { EditIntent, EditOptions, EditResult } from './types';

const run = (files: string | Record<string, string>, intent: EditIntent, opts?: EditOptions) => {
	const s = setup(files);
	const result: EditResult = applyIntent(s.snap, s.index, intent, opts);
	return { snap: s.snap, result };
};
const after = (files: string | Record<string, string>, intent: EditIntent, opts?: EditOptions) => {
	const { snap, result } = run(files, intent, opts);
	return textsAfter(snap, result);
};
const reason = (files: string | Record<string, string>, intent: EditIntent, opts?: EditOptions) => {
	const { result } = run(files, intent, opts);
	return result.status === 'edit' ? 'edit' : `${result.status} ${result.reason}`;
};

describe('the text', () => {
	it.each(EDITED.map((c) => [`${c.body} + ${c.change}`, c] as const))('%s', (_n, c) => {
		expect(after(planOf(c.body), change(c.change))['plan.tjp']).toBe(planOf(c.after));
	});

	it('undoes byte for byte, and selects the value', () => {
		const workspace = createWorkspace({
			entry: 'plan.tjp',
			files: { 'plan.tjp': planOf('effort 2d | allocate r') },
		});
		const s = setupWorkspace(workspace);
		const r = applyIntent(s.snap, s.index, change('actual:effort 5d'));
		if (r.status !== 'edit' || !r.edit.select) throw new Error('no edit');
		const applied = applyEdit(workspace, r.edit);
		if (applied === 'stale') throw new Error(applied);
		const now = workspace.snapshot();
		const { from, to } = r.edit.select;
		expect(now.files.get('plan.tjp')?.text.sliceString(from, to)).toBe('5d');
		const undo = undoEdit(applied, now);
		if (!undo) throw new Error('no inverse');
		workspace.apply(undo);
		expect(workspace.snapshot().files.get('plan.tjp')?.text.toString()).toBe(
			planOf('effort 2d | allocate r'),
		);
	});

	it('keeps comments, tabs, line breaks and one-line bodies', () => {
		const head = HEAD.replace(/\n/g, '\r\n');
		expect(
			after(
				`${head}task a "A" {\r\n\teffort 2d # rough\r\n\r\n\tallocate r\r\n}\r\n`,
				change('actual:effort 5d'),
			)['plan.tjp'],
		).toBe(
			`${head}task a "A" {\r\n\teffort 2d # rough\r\n\tactual:effort 5d\r\n\r\n\tallocate r\r\n}\r\n`,
		);
		expect(
			after(`${HEAD}task a "A" { effort 2d allocate r }\n`, change('actual:effort 5d'))['plan.tjp'],
		).toBe(`${HEAD}task a "A" { effort 2d actual:effort 5d allocate r }\n`);
	});

	it('the top scenario by its id is the plain edit, whatever way it is written', () => {
		const plain = after(planOf('effort 2d'), change('effort 5d'));
		expect(after(planOf('effort 2d'), change('plan:effort 5d'))).toEqual(plain);
		const { result } = run(planOf('effort 2d'), change('plan:effort 5d'));
		expect(result.status === 'edit' && result.edit.intent).toEqual(change('effort 5d'));
		expect(after(planOf('plan:effort 2d | allocate r'), change('actual:effort 5d'))).toEqual({
			'plan.tjp': planOf('plan:effort 2d | actual:effort 5d | allocate r'),
		});
	});

	it('a value the scenario has of its own already is no change', () => {
		const body = 'effort 2d | allocate r | actual:effort 5d';
		expect(reason(planOf(body), change('actual:effort 5d'))).toBe('noop already-set');
		expect(reason(planOf(body), change('late:effort'))).toBe('noop not-present');
		expect(reason(planOf(body), change('actual:length'))).toBe('noop not-present');
	});
});

describe('several files', () => {
	const files = (a: string, b: string, more = ''): Record<string, string> => ({
		'plan.tjp': `${HEAD}include "a.tji"\ninclude "b.tji"\n${more}`,
		'a.tji': a,
		'b.tji': b,
	});

	it('goes after the last plain statement, in a supplement of another file', () => {
		const a = 'task a "A" {\n  allocate r\n}\n';
		const b = 'supplement task a {\n  effort 2d\n  note "x"\n}\n';
		expect(after(files(a, b), change('actual:effort 5d'))).toEqual(
			files(a, 'supplement task a {\n  effort 2d\n  actual:effort 5d\n  note "x"\n}\n'),
		);
	});

	it('a statement that would not count, or cost a scenario its own value, is not written there', () => {
		const s = setup(planOf('priority 1 | effort 2d | allocate r | late:priority 5'));
		const task = s.index.tasks.get('a');
		const [plain, , , late] = task?.attrs.map((a) => a.statement) ?? [];
		if (!task || !plain || !late) throw new Error('no task');
		const value = task.attrs[0]?.parsed ?? null;
		const put = (scenario: string, from: number) =>
			checkChange(s.ctx, task, {
				scenario,
				attr: 'priority',
				value,
				at: { ...late, from, to: from },
				replaces: [],
			});
		expect(put('actual', plain.to)).toBeNull();
		expect(put('actual', late.to)).toMatchObject({ reason: 'reading-order', at: [late] });
		expect(put('plan', late.to)).toMatchObject({ reason: 'reading-order', at: [late] });
		expect(put('actual', plain.from)).toMatchObject({ reason: 'reading-order', at: [plain] });
	});

	it('text read several times is asked about, and changed when confirmed', () => {
		const text = {
			'plan.tjp': `${HEAD}task x "X" { }\ntask y "Y" { }\ninclude "s.tji" { taskprefix x }\ninclude "s.tji" { taskprefix y }\n`,
			's.tji': 'task a "A" {\n  effort 2d\n  allocate r\n}\n',
		};
		const intent = { ...change('actual:effort 5d'), task: 'x.a' };
		const { result } = run(text, intent);
		expect(result).toMatchObject({ reason: 'shared-declaration', affects: ['x.a', 'y.a'] });
		expect(after(text, intent, { confirmShared: true })['s.tji']).toBe(
			'task a "A" {\n  effort 2d\n  actual:effort 5d\n  allocate r\n}\n',
		);
	});
});

describe('what is refused', () => {
	it.each(REFUSED.map((c) => [`${c.body} + ${c.change}`, c] as const))('%s', (_n, c) => {
		expect(reason(planOf(c.body), change(c.change))).toBe(`refused ${c.reason}`);
	});

	it.each([
		['note "x"', 'not-in-scenario'],
		['scheduling alap', 'not-in-scenario'],
		['minstart 2026-01-06', 'not-in-scenario'],
		['effort', 'edit'],
		['effort 0d', 'invalid-value'],
		['complete 120', 'invalid-value'],
		['start 2025-01-01', 'invalid-value'],
	])('actual:%s: %s', (text, why) => {
		const r = reason(planOf('effort 2d | allocate r | actual:effort 3d'), change(`actual:${text}`));
		expect(r).toBe(why === 'edit' ? why : `refused ${why}`);
	});

	it('a scenario the plan has not', () => {
		expect(reason(planOf('effort 2d'), change('other:effort 3d'))).toBe('refused unknown-target');
		const none = planOf('effort 2d').replace(/ {2}scenario.*\n/, '');
		expect(reason(none, change('actual:effort 3d'))).toBe('refused unknown-target');
		expect(reason(none, change('plan:effort 3d'))).toBe('edit');
	});

	it('a size on a group, but not its dates', () => {
		const group = planOf('task b "B" { duration 1d }');
		expect(reason(group, change('actual:effort 3d'))).toBe('refused conflicting-attribute');
		expect(after(group, change('actual:start 2026-01-13'))['plan.tjp']).toBe(
			planOf('actual:start 2026-01-13 | task b "B" { duration 1d }'),
		);
	});

	it('what a group gives its tasks in the scenario', () => {
		const text = planOf('actual:priority 700 | task b "B" { duration 1d }');
		const b = { ...change('actual:priority'), task: 'a.b' };
		expect(reason(text, b)).toBe('refused inherited');
		expect(reason(text, change('actual:priority'))).toBe('edit');
	});

	it('what a macro writes, or may write', () => {
		const macro = (def: string, body: string): string =>
			planOf(body).replace('task z', `macro m [${def}]\ntask z`);
		expect(reason(macro('4d', 'effort 2d | actual:effort ${m}'), change('actual:effort 5d'))).toBe(
			'refused text-only',
		);
		expect(reason(macro('4d', 'effort 2d | actual:effort ${m}'), change('actual:effort'))).toBe(
			'refused text-only',
		);
		expect(reason(macro('actual:effort 4d', 'effort 2d | ${m}'), change('actual:effort 5d'))).toBe(
			'refused macro-in-body',
		);
		expect(reason(macro('note "x"', 'effort 2d | ${m}'), change('actual:complete 5'))).toBe('edit');
	});
});

describe('batch', () => {
	it('takes edits per scenario, each on the text before it', () => {
		const step = (text: string) => change(text);
		const text = after(planOf('effort 2d | allocate r'), {
			type: 'batch',
			intents: ['actual:effort 5d', 'effort 3d', 'actual:complete 50', 'actual:length 4d'].map(
				step,
			),
		});
		expect(text['plan.tjp']).toBe(
			planOf('effort 3d | actual:length 4d | allocate r | actual:complete 50'),
		);
	});

	it('is refused whole when one of them is', () => {
		const intents = [change('actual:start 2026-01-06'), change('actual:end 2026-01-23')];
		expect(reason(planOf('effort 2d | allocate r'), { type: 'batch', intents })).toBe(
			'refused conflicting-attribute',
		);
	});
});
