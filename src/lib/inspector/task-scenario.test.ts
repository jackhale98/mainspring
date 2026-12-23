// SPDX-License-Identifier: GPL-2.0-or-later
// A task's fields while a scenario below the top one is on screen (field.ts, task.ts), and what a move
// writes there (gantt/intents-move.ts).
import { describe, expect, it } from 'vitest';
import { planAction, type ActionContext } from '../gantt/intents';
import { fixtureFrom } from '../gantt/intents-testing';
import { showing } from '../schedule/finish';
import { at, dep, plan } from '../schedule/testing';
import { workingTimeOf } from '../schedule/working-time';
import { taskDetails } from './task';

const TEXT = `project p "P" 2026-01-05 +8w {
  scenario plan "Plan" { scenario actual "Actual" }
}
task a "A" {
  start 2026-01-05
  effort 2d
  actual:effort 5d
  complete 20
}
task b "B" {
  depends a
  length 1d
  actual:priority 700
}
`;
const spans = { a: { start: at(0, 9), end: at(1, 17) }, b: { start: at(2, 9), end: at(2, 17) } };
const base = plan(
	[
		['a', spans.a],
		['b', { ...spans.b, depends: [dep('a')] }],
	],
	{
		scenarios: [
			{ id: 'plan', name: 'Plan', parent: null, active: true },
			{ id: 'actual', name: 'Actual', parent: 'plan', active: true },
		],
	},
);
const both = {
	...base,
	tasks: base.tasks.map((t) => {
		const s = Object.values(t.scenarios)[0];
		return s ? { ...t, scenarios: { plan: s, actual: s } } : t;
	}),
};
const f = fixtureFrom({ 'plan.tjp': TEXT }, 'plan.tjp', both);
const seen = (id: string, scenario: string) => {
	const d = taskDetails({ index: f.index, result: showing(both, scenario), analysis: null }, id);
	if (!d) throw new Error(id);
	return d;
};

describe('the details in a scenario below the top one', () => {
	it('show its own values, and say where the others come from', () => {
		const a = seen('a', 'actual');
		expect(a.size).toMatchObject({ kind: 'own', text: '5d', from: null });
		expect(a.start).toMatchObject({ kind: 'inherited', text: '2026-01-05', fromName: 'Plan' });
		expect(a.complete).toMatchObject({ kind: 'inherited', text: '20', fromName: 'Plan' });
		expect(a.end.kind).toBe('unset');
		const b = seen('b', 'actual');
		expect(b.size).toMatchObject({ kind: 'own', attr: 'length', text: '1d', from: 'Plan' });
		expect(b.priority).toMatchObject({ kind: 'own', text: '700' });
	});
	it('show what a group says for the scenario, and which size makes it a milestone there', () => {
		const text = `project p "P" 2026-01-05 +8w {
  scenario plan "Plan" { scenario actual "Actual" }
}
task g "G" {
  priority 600
  actual:priority 800
  task a "A" { milestone actual:effort 2d }
  task b "B" { effort 2d actual:milestone }
}
`;
		const g = fixtureFrom({ 'plan.tjp': text }, 'plan.tjp', both);
		const in_ = (id: string, scenario: string, ws = false) =>
			taskDetails(
				{
					index: g.index,
					result: showing(both, scenario),
					analysis: null,
					...(ws ? { ws: g.snap } : {}),
				},
				id,
			);
		for (const ws of [false, true]) {
			expect(in_('g.a', 'actual', ws)?.priority).toMatchObject({ text: '800', fromName: 'G' });
			expect(in_('g.a', 'plan', ws)?.priority).toMatchObject({ text: '600', fromName: 'G' });
		}
		expect(in_('g.a', 'actual')).toMatchObject({ milestone: false, size: { text: '2d' } });
		expect(in_('g.a', 'plan')).toMatchObject({ milestone: true, size: { kind: 'blocked' } });
		expect(in_('g.b', 'actual')).toMatchObject({ milestone: true, size: { kind: 'blocked' } });
		expect(in_('g.b', 'plan')).toMatchObject({ milestone: false, size: { text: '2d' } });
	});
	it('show the plan as it is written in the top one', () => {
		const a = seen('a', 'plan');
		expect(a.size).toMatchObject({ kind: 'own', text: '2d', from: null });
		expect(a.start).toMatchObject({ kind: 'own', text: '2026-01-05' });
		expect(seen('b', 'plan').priority.kind).toBe('unset');
	});
});

describe('a move', () => {
	const move = (scenario: string) => {
		const ctx: ActionContext = {
			index: f.index,
			result: showing(both, scenario),
			analysis: null,
			wt: both.project && workingTimeOf(both.project),
			move: null,
		};
		return planAction({ type: 'move', task: 'b', days: 1 }, ctx);
	};
	it('writes a start in the scenario, as a gap would move the baseline too', () => {
		expect(move('plan')).toMatchObject({ status: 'ask-move-preference' });
		expect(move('actual')).toMatchObject({
			status: 'intent',
			intent: { type: 'setAttr', task: 'b', attr: 'start' },
		});
	});
});
