// SPDX-License-Identifier: GPL-2.0-or-later
// addScenario, and setAttr and removeAttr in a scenario below the top one (phase-5.md 5.4). The oracle,
// written from the spec:
// - without scenarios both are declared, at the header's end but before a `trackingscenario`; else the
//   new one goes in its parent's statement;
// - `late:effort 5d` goes after the last statement it takes the place of, or before one of a scenario
//   below, else by its rank; the scenario's own statement is rewritten where it is. Nothing without the
//   prefix changes, nor any other scenario's.
// attr.ts draws the plain intent and hands it over here (`inScenario`).
import type { EditIntent, IntentOf, TaskAttr } from '../../../src/lib/tjp/edit/types';
import {
	insertZone,
	lineEndOf,
	normValue,
	rg,
	SIZING,
	stmtZone,
	type Facts,
	type Rg,
	type Sem,
	type StmtF,
	type TaskF,
} from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Drawn, Family, Region } from './types';
import { own, task } from './util';
import '../../../src/lib/tjp/edit/scenarios';

type AttrIntent = IntentOf<'setAttr'> | IntentOf<'removeAttr'>;

const SCOPED: readonly string[] = [...SIZING, 'start', 'end', 'complete', 'priority'];
const DIRECTING = ['start', 'end', 'period', 'scheduling', 'depends', 'precedes'];
const sizing = (attr: string): boolean => (SIZING as readonly string[]).includes(attr);

/** The scenarios below the top one. */
const derived = (f: Facts): string[] =>
	f.scenarios.filter((s) => s.parent !== null).map((s) => s.id);

const of = (t: TaskF, scenario: string, attr: string): StmtF[] =>
	t.stmts.filter((s) => s.scenario === scenario && (sizing(attr) ? sizing(s.key) : s.key === attr));

/** The plain intent as one in a scenario, in some of the cases where the plan has one. */
export function inScenario(drawn: Drawn | null, f: Facts, rng: Rng): Drawn | null {
	const ids = derived(f);
	if (!drawn || drawn.mustRefuse || ids.length === 0) return drawn;
	const { intent } = drawn;
	if (intent.type !== 'setAttr' && intent.type !== 'removeAttr') return drawn;
	if (!rng.chance(0.5)) return drawn;
	if (intent.type === 'removeAttr') {
		const all = f.tasks.flatMap((t) =>
			t.stmts
				.filter((s) => !s.macro && SCOPED.includes(s.key) && ids.includes(s.scenario ?? ''))
				.map((s) => [t.id, s] as const),
		);
		if (all.length === 0) return drawn;
		const [id, s] = rng.pick(all);
		const attr = s.key as TaskAttr;
		return { intent: { type: 'removeAttr', task: id, attr, scenario: s.scenario as string } };
	}
	if (!SCOPED.includes(intent.attr)) return drawn;
	// Whether a start fits a dependency depends on the schedule.
	const t = task(f, intent.task);
	if (intent.attr === 'start' && t.stmts.some((s) => s.key === 'depends' || s.key === 'precedes'))
		return drawn;
	return { intent: { ...intent, scenario: rng.pick(ids) } };
}

/** From a statement to the end of the line after it. */
const after = (f: Facts, s: { range: Rg }): Rg =>
	rg(s.range.file, s.range.from, lineEndOf(f.texts[s.range.file] ?? '', s.range.to) + 2);

/** Where an intent in a scenario may change text (module comment). */
export function scenarioRegion(intent: AttrIntent, scenario: string, f: Facts): Region {
	const t = task(f, intent.task);
	const { attr } = intent;
	const mine = of(t, scenario, attr);
	if (intent.type === 'removeAttr')
		return mine.filter((s) => s.key === attr).flatMap((s) => stmtZone(f, s));
	const family = sizing(attr) ? [...SIZING, 'milestone'] : [attr, 'period'];
	const wide = attr === 'start' || attr === 'end' ? DIRECTING : family;
	const last = mine[mine.length - 1];
	const early = last && own(t, ...family).some((s) => s.seq > last.seq);
	if (last && !early) return sizing(attr) ? mine.flatMap((s) => stmtZone(f, s)) : [last.range];
	const others = t.stmts.filter((s) => !mine.includes(s));
	const over = others.filter((s) => family.includes(s.key)).map((s) => after(f, s));
	const near = others
		.filter((s) => wide.includes(s.key))
		.flatMap((s) => [after(f, s), rg(s.range.file, startOf(s), s.range.from)]);
	return [...insertZone(f, t, attr), ...over, ...near, ...mine.flatMap((s) => stmtZone(f, s))];
}

/** The start of a statement with the comment lines above it, when its body is known. */
const startOf = (s: StmtF): number =>
	s.body?.elems.find((e) => e.from === s.range.from)?.start ?? s.range.from;

export function scenarioExpect(sem: Sem, intent: AttrIntent, scenario: string): Sem {
	const out = structuredClone(sem);
	const attrs = out.tasks.find((t) => t.id === intent.task)?.attrs;
	if (!attrs) return out;
	const key = (k: string): string => `${scenario}:${k}`;
	const { attr } = intent;
	if (intent.type === 'removeAttr') delete attrs[key(attr)];
	else {
		const was = sizing(attr) ? [] : (attrs[key(attr)] ?? []).slice(0, -1);
		if (sizing(attr)) for (const k of SIZING) delete attrs[key(k)];
		attrs[key(attr)] = [...was, normValue(String(intent.value))];
	}
	return out;
}

function draw(f: Facts, rng: Rng): Drawn | null {
	if (!f.project) return null;
	const ids = f.scenarios.map((s) => s.id);
	const parent = ids.length > 0 ? rng.pick(ids) : 'plan';
	const id = rng.pick(['actual', 'what_if', 'task'].filter((x) => !ids.includes(x)));
	const intent = { type: 'addScenario' as const, id, name: 'What "if"', parent };
	const refuse = (more: object, reason: string): Drawn => ({
		intent: { ...intent, ...more },
		mustRefuse: [reason, 'text-only', 'macro-in-body'],
	});
	if (rng.chance(0.06)) return refuse({ id: parent }, 'id-collision');
	if (rng.chance(0.06)) return refuse({ parent: 'nowhere' }, 'unknown-target');
	return { intent };
}

function region(intent: EditIntent, f: Facts): Region {
	if (intent.type !== 'addScenario' || !f.project) return [];
	const up = f.scenarios.find((s) => s.id === intent.parent);
	if (up) return [after(f, up)];
	const { body, block } = f.project;
	if (!body) return [after(f, { range: block })];
	const at = body.elems.findIndex((e) => e.key === 'trackingscenario');
	const next = body.elems[at];
	const prev = at < 0 ? body.elems[body.elems.length - 1] : body.elems[at - 1];
	return [rg(body.file, prev?.to ?? body.open, next?.start ?? body.close)];
}

export const scenarioFamily: Family = {
	name: 'scenario',
	types: ['addScenario'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region,
	expect(sem, _f, intent) {
		const out = structuredClone(sem);
		if (intent.type !== 'addScenario') return out;
		if (out.scenarios.length === 0) out.scenarios.push(`${intent.parent}<`);
		out.scenarios.push(`${intent.id}<${intent.parent}`);
		return out;
	},
};
