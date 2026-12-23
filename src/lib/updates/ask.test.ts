// SPDX-License-Identifier: GPL-2.0-or-later
// Who is asked about what (ask.ts). On every golden plan that schedules (phase-5.md, release 4a, 1 and 2): each
// link stays under the limit, holds the tasks the engine booked the person on and no other, and has no
// name of anybody else in it.
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../engine/timezone';
import { fixtureFrom, goldenResult } from '../gantt/intents-testing';
import { finishScenario } from '../schedule/finish';
import { workingTimeOf } from '../schedule/working-time';
import { golden } from '../tjp/index/testing';
import { goldenIds } from './testing';
import { askLink, byRef, people, statusDay, type AskSource, type Person } from './ask';
import { refOf } from './bytes';
import { MAX_LINK, readAsk } from './codec';

const PAGE = 'https://jackhale98.github.io/mainspring/update/';
const ROUND = { round: 0xfffffff0, replyTo: 'project.lead@example.org' };

function source(id: string): AskSource | null {
	const result = goldenResult(id);
	const scenario = finishScenario(result);
	const p = result.project;
	if (!p || scenario === null) return null;
	const ws = golden(id).snapshot();
	const files = Object.fromEntries([...ws.files].map(([k, f]) => [k, f.text.toString()]));
	const zones = createTimeZoneHost();
	const cal = {
		startEpoch: Date.parse(p.start) / 1000,
		env: { zone: p.timezone, zones },
	};
	const { index } = fixtureFrom(files, ws.entry, result);
	return { result, scenario, index, wt: workingTimeOf(p, zones), cal };
}

/** `s` with its status date moved to `share` of the plan: most golden plans have it at their start. */
function at(s: AskSource, share: number): AskSource {
	const p = s.result.project;
	if (!p) return s;
	const [a, b] = [Date.parse(p.start), Date.parse(p.end)];
	const now = new Date(a + Math.round(((b - a) * share) / 3_600_000) * 3_600_000).toISOString();
	return { ...s, result: { ...s.result, project: { ...p, now } } };
}

describe('the links of the golden plans', () => {
	it('hold one person’s tasks, nobody else’s, and stay under the limit', async () => {
		let links = 0;
		let longest = 0;
		for (const id of goldenIds()) {
			const base = source(id);
			if (!base) continue;
			const names = new Map(base.result.resources.map((r) => [r.id, r.name]));
			const booked = new Map(
				base.result.tasks.map((t) => [refOf(t.id), t.scenarios[base.scenario]?.allocated ?? []]),
			);
			for (const share of [0, 0.3, 0.7]) {
				const s = at(base, share);
				const round = { ...ROUND, day: statusDay(s), planName: s.result.project?.name ?? '' };
				for (const p of people(s)) {
					const made = await askLink(PAGE, round, p);
					links++;
					longest = Math.max(longest, made.link.length);
					expect(made.link.length, `${id} ${p.id}`).toBeLessThanOrEqual(MAX_LINK);
					expect(made.tasks.length).toBeGreaterThan(0);
					expect(made.tasks.length + made.left.length).toBe(p.tasks.length);
					const r = await readAsk(made.link);
					if (!r.ok) throw new Error(`${id} ${p.id}: ${r.problem}`);
					expect(r.value).toMatchObject({ ...round, person: refOf(p.id), personName: p.name });
					expect(r.value.tasks.map((t) => t.ref)).toEqual(made.tasks.map((t) => t.ref));
					for (const t of r.value.tasks) expect(booked.get(t.ref)).toContain(p.id);
					// The other people's names, unless a task or the plan is named like them.
					const { personName: _p, planName: _n, tasks, ...rest } = r.value;
					const own = new Set([p.name, ...tasks.flatMap((t) => [t.name, t.group])]);
					const all = JSON.stringify([rest, [...own]]);
					for (const [other, name] of names)
						if (other !== p.id && name.length > 3 && !own.has(name) && !inOwn(own, name))
							expect(all, `${id} ${p.id}`).not.toContain(name);
				}
			}
		}
		expect(links).toBeGreaterThan(300);
		expect(longest).toBeGreaterThan(400);
	}, 240_000);
});
const inOwn = (own: ReadonlySet<string>, name: string): boolean =>
	[...own].some((o) => o.includes(name));

const many = (n: number): Person => ({
	id: 'ana',
	name: 'Ana',
	tasks: Array.from({ length: n }, (_, i) => {
		// Names that hardly compress.
		const name = Array.from({ length: 4 }, (_, k) => refOf(`${i} ${k}`).toString(36)).join(' ');
		return {
			id: `t${i}`,
			ref: refOf(`t${i}`),
			name,
			group: '',
			start: 20_000 + ((i * 7) % n),
			end: 20_200,
			complete: null,
			expected: null,
			effort: null,
			milestone: false,
			late: false,
		};
	}),
});

describe('a link that would be too long', () => {
	it('leaves out the fewest tasks, those that start last, and says which', async () => {
		const round = { ...ROUND, day: 20_000, planName: 'P' };
		const p = many(120);
		const { link, tasks, left } = await askLink(PAGE, round, p);
		expect(link.length).toBeLessThanOrEqual(MAX_LINK);
		expect(tasks.length + left.length).toBe(120);
		expect(tasks.length).toBeGreaterThan(20);
		expect(Math.min(...left.map((t) => t.start))).toBeGreaterThanOrEqual(
			Math.max(...tasks.map((t) => t.start)),
		);
		// One more would not have fitted.
		const next = [...left].sort((a, b) => a.start - b.start)[0];
		const more = p.tasks.filter((t) => tasks.includes(t) || t === next);
		const again = await askLink(PAGE, round, { ...p, tasks: more });
		expect(again.left).toHaveLength(1);
		expect((await askLink(PAGE, round, many(3))).left).toEqual([]);
	});
});

describe('byRef', () => {
	it('drops both of two ids with one reference', () => {
		// Two texts with the same CRC-32.
		expect(refOf('plumless')).toBe(refOf('buckeroo'));
		expect([...byRef(['a', 'plumless', 'buckeroo', 'b']).values()]).toEqual(['a', 'b']);
	});
});
