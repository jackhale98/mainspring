// SPDX-License-Identifier: GPL-2.0-or-later
// `addResource` with `members` (user, 2026-12-17) against the wasm engine booted in Node
// (engine/golden/run-wasm.mjs; phase-1.md 9.3 P4): a group added with its first members, then a
// member allocated to an effort task by the `allocate` intent on the edited text, schedules with
// no error; the engine reads the group as a group with the members under it, a member inherits
// the group's efficiency written before it, and the member books the task. fast-check draws the
// parent, the names (colliding ones too), the indent unit and the line break. Needs the built
// engine (npm run build:engine); skipped without it, except with TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../../../engine/golden/run-wasm.mjs';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleResult } from '../../../engine/protocol';
import type { NodeEngine } from '../../../engine/runtime';
import { applyIntent } from './apply';
import { setup, textsAfter } from './testing';
import type { EditIntent, NewMember } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['MEMBERS_ENGINE_RUNS'] ?? 8);

const PLAN = `project p "P" 2026-01-05 - 2026-03-27 {
  now 2026-01-05
}

resource team "Team" {
  resource ann "Ann"
}

task t "T" {
  effort 4d
  allocate ann
}
`;

let engine: NodeEngine;
let revision = 0;

const schedule = (text: string): ScheduleResult =>
	engine.schedule({ files: { 'plan.tjp': text }, entry: 'plan.tjp', revision: ++revision });

const problems = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);

/** Applies `intent` to `text`; throws unless it gives an edit. */
function edit(text: string, intent: EditIntent): string {
	const s = setup(text);
	const r = applyIntent(s.snap, s.index, intent);
	if (r.status !== 'edit') throw new Error(`${JSON.stringify(intent)}: ${JSON.stringify(r)}`);
	return textsAfter(s.snap, r)['plan.tjp'] ?? '';
}

/** Adds the group, then allocates its first member (by the id the index reads) to `t`. */
function addAndAllocate(
	text: string,
	parent: string | null,
	members: readonly NewMember[],
	attrs: Array<['efficiency', string]> = [],
): { text: string; group: string; member: string } {
	const before = new Set(setup(text).index.resources.keys());
	const added = edit(text, {
		type: 'addResource',
		parent,
		index: 9,
		name: 'Developers',
		members,
		attrs,
	});
	const fresh = [...setup(added).index.resources.keys()].filter((id) => !before.has(id));
	const [group = '', member = ''] = fresh;
	const allocated = edit(added, { type: 'allocate', task: 't', resources: [member] });
	return { text: allocated, group, member };
}

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('a group added with members schedules', () => {
	beforeAll(async () => {
		engine = await bootNodeEngine({ log: () => {} });
	}, 120_000);

	it('reads the group and its members, and the member books the task', () => {
		const base = schedule(PLAN);
		expect(base.ok).toBe(true);
		const { text, group, member } = addAndAllocate(
			PLAN,
			'team',
			[{ name: 'Jack' }, { name: 'Jill' }],
			[['efficiency', '2.0']],
		);
		expect(text).toContain(
			'  resource developers "Developers" {\n    efficiency 2.0\n    resource jack "Jack"\n    resource jill "Jill"\n  }\n',
		);
		expect(text).toContain('allocate jack');
		const r = schedule(text);
		expect(problems(r)).toEqual([]);
		expect(r.ok).toBe(true);
		const res = (id: string) => r.resources.find((x) => x.id === id);
		expect(res(group)).toMatchObject({ parent: 'team', group: true });
		expect(res(member)).toMatchObject({ parent: group, group: false, name: 'Jack' });
		expect(res('jill')).toMatchObject({ parent: group, group: false });
		const sc = r.project?.scenarios[0]?.id ?? 'plan';
		expect(res(member)?.scenarios[sc]?.efficiency).toBe(2);
		expect(r.bookings.some((b) => b.resource === member && b.task === 't')).toBe(true);
		expect(r.bookings.some((b) => b.resource === 'ann')).toBe(false);
		// Efficiency 2.0 inherited: the 4d effort takes two working days instead of four.
		const end = (x: ScheduleResult) => x.tasks.find((t) => t.id === 't')?.scenarios[sc]?.end ?? 0;
		expect(end(r)).toBeLessThan(end(base));
	});

	it('schedules for random parents, names, indents and line breaks', () => {
		const names = fc.constantFrom('Jack', 'Ann', 'Developers', 'Zoë "Z"', "O'Neil", 'x');
		fc.assert(
			fc.property(
				fc.record({
					parent: fc.constantFrom(null, 'team', 'ann'),
					members: fc.array(names, { minLength: 1, maxLength: 3 }),
					tabs: fc.boolean(),
					crlf: fc.boolean(),
				}),
				({ parent, members, tabs, crlf }) => {
					let text = tabs ? PLAN.replace(/^ {2}/gm, '\t') : PLAN;
					if (crlf) text = text.replace(/\n/g, '\r\n');
					const out = addAndAllocate(
						text,
						parent,
						members.map((name) => ({ name })),
					);
					const r = schedule(out.text);
					expect(problems(r), out.text).toEqual([]);
					const got = r.resources.filter((x) => x.parent === out.group).map((x) => x.name);
					expect(got).toEqual(members);
					expect(r.bookings.some((b) => b.resource === out.member && b.task === 't')).toBe(true);
					return r.ok;
				},
			),
			{ numRuns: RUNS, ...SEED },
		);
	}, 120_000);
});
