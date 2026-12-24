// SPDX-License-Identifier: GPL-2.0-or-later
// addScenario, and setAttr and removeAttr in a scenario below the top one (phase-5.md 5.4). The oracle,
// written from the spec:
// - without scenarios both are declared, at the header's end but before a `trackingscenario`; else the
//   new one goes in its parent's statement; the parent's bookings are written once more for the new one,
//   each behind the last of its task, unless the parent is the tracking scenario or below it, where TaskJuggler
//   copies them itself;
// - `late:effort 5d` goes after the last statement it takes the place of, or before one of a scenario
//   below, else by its rank; the scenario's own statement is rewritten where it is. Nothing without the
//   prefix changes, nor any other scenario's.
// - renameScenario changes the string in the declaration;
// - deleteScenario only takes text away: the declaration, the statements with the prefix, blanks around
//   them and the braces left with nothing between. Comments and everything else stay.
// attr.ts draws the plain intent and hands it over here (`inScenario`).
import type { EditIntent, IntentOf, IntentType, TaskAttr } from '../../../src/lib/tjp/edit/types';
import {
	insertZone,
	lineEndOf,
	normValue,
	rg,
	scenarioSem,
	SIZING,
	stmtZone,
	type Facts,
	type Rg,
	type Sem,
	type StmtF,
	type TaskF,
} from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family, Region } from './types';
import { own, task } from './util';
import '../../../src/lib/tjp/edit/scenarios-manage';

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

function drawManaged(type: IntentType, f: Facts, rng: Rng): Drawn | null {
	if (f.scenarios.length === 0) return null;
	const [top] = f.scenarios;
	// Mostly one that can go.
	const all = type === 'deleteScenario' && rng.chance(0.9) ? f.scenarios.slice(1) : f.scenarios;
	const { id } = rng.pick(all.length > 0 ? all : f.scenarios);
	const refuse = (intent: EditIntent, ...reasons: string[]): Drawn => ({
		intent,
		mustRefuse: [...reasons, 'text-only', 'macro-in-body'],
	});
	if (rng.chance(0.06)) {
		const intent = { id: 'nowhere', name: 'X' };
		return refuse(
			type === 'renameScenario' ? { type, ...intent } : { type: 'deleteScenario', id: intent.id },
			'unknown-target',
		);
	}
	if (type === 'renameScenario') {
		if (rng.chance(0.06)) return refuse({ type, id, name: 'a ${b}' }, 'unsafe-text');
		return { intent: { type, id, name: rng.pick(['What "if"', 'Late, again', 'B']) } };
	}
	if (id === top?.id) return refuse({ type: 'deleteScenario', id }, 'unsupported-form');
	return { intent: { type: 'deleteScenario', id } };
}

/** Whether a change takes away only what is of scenario `id`, with blanks and braces around it. */
function takesOnly(id: string, c: Change, f: Facts): boolean {
	if (c.insert !== '') return false;
	const own = [...f.tasks, ...f.resTree]
		.flatMap((t) => t.stmts.filter((s) => s.scenario === id).map((s) => s.range))
		.concat(f.scenarios.filter((s) => s.id === id).map((s) => s.range));
	let rest = '';
	for (let i = c.from; i < c.to; i++)
		if (!own.some((r) => r.file === c.file && r.from <= i && i < r.to))
			rest += f.texts[c.file]?.[i] ?? '';
	return /^(?:\s*\{?|\s*\{?\s*\}?)$/.test(rest);
}

/** The parent's own bookings that a new scenario below it gets (module comment). */
function copied(f: Facts, parent: string): { t: TaskF; s: StmtF }[] {
	const tracking = f.project?.stmts.find((s) => s.key === 'trackingscenario');
	const up = (id: string | null | undefined): string[] =>
		id ? [id, ...up(f.scenarios.find((s) => s.id === id)?.parent)] : [];
	if (tracking && up(parent).includes(normValue(tracking.text))) return [];
	const top = f.scenarios[0]?.id ?? 'plan';
	return f.tasks.flatMap((t) =>
		t.stmts
			.filter((s) => s.key === 'booking' && !s.macro && (s.scenario ?? top) === parent)
			.map((s) => ({ t, s })),
	);
}

function region(intent: EditIntent, f: Facts): Region {
	if (intent.type === 'renameScenario')
		return f.scenarios
			.filter((s) => s.id === intent.id)
			.map(({ range }) => {
				const text = f.texts[range.file] ?? '';
				const from = text.indexOf('"', range.from);
				return rg(range.file, from, text.indexOf('"', from + 1) + 1);
			});
	if (intent.type === 'deleteScenario') return (c) => takesOnly(intent.id, c, f);
	if (intent.type !== 'addScenario' || !f.project) return [];
	const work = copied(f, intent.parent).map(({ s }) => after(f, s));
	const up = f.scenarios.find((s) => s.id === intent.parent);
	if (up) return [after(f, up), ...work];
	const { body, block } = f.project;
	if (!body) return [after(f, { range: block }), ...work];
	const at = body.elems.findIndex((e) => e.key === 'trackingscenario');
	const next = body.elems[at];
	const prev = at < 0 ? body.elems[body.elems.length - 1] : body.elems[at - 1];
	return [rg(body.file, prev?.to ?? body.open, next?.start ?? body.close), ...work];
}

export const scenarioFamily: Family = {
	name: 'scenario',
	types: ['addScenario', 'renameScenario', 'deleteScenario'],
	draw: (type, f, _sem, rng, aim) =>
		aim ? null : type === 'addScenario' ? draw(f, rng) : drawManaged(type, f, rng),
	region,
	expect(sem, f, intent) {
		const out = structuredClone(sem);
		if (intent.type === 'renameScenario')
			out.scenarios = f.scenarios.map((s) =>
				scenarioSem(s.id, s.parent, s.id === intent.id ? intent.name : s.name),
			);
		if (intent.type === 'deleteScenario') {
			const { id } = intent;
			const others = f.scenarios.filter((s) => s.id !== id);
			out.scenarios = others.map((s) => scenarioSem(s.id, s.parent, s.name));
			out.deps = out.deps.filter((d) => !d.includes(`|${id}|`));
			for (const x of [...out.tasks, ...out.resources])
				for (const k of Object.keys(x.attrs)) if (k.startsWith(`${id}:`)) delete x.attrs[k];
		}
		if (intent.type !== 'addScenario') return out;
		if (out.scenarios.length === 0) out.scenarios.push(scenarioSem(intent.parent, null, 'Plan'));
		out.scenarios.push(scenarioSem(intent.id, intent.parent, intent.name));
		for (const { t, s } of copied(f, intent.parent)) {
			const attrs = out.tasks.find((x) => x.id === t.id)?.attrs;
			if (attrs) (attrs[`${intent.id}:booking`] ??= []).push(normValue(s.text));
		}
		return out;
	},
};
