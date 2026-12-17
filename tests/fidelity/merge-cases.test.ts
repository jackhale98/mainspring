// SPDX-License-Identifier: GPL-2.0-or-later
// The merges of the T6 review round 5 cases, scheduled in the real engine (the built
// public/engine bundle in Node): every resolution (Take mine and Take theirs, or the clean merge)
// of each case, both ways round, must schedule without an error a side does not have on its own,
// and without a message that says
// a value or a declaration was said twice (merge.property.test.ts `GUARANTEED`) more often than
// the sides do; and where the two sides declare a resource under different parents, a choice keeps
// it under that side's parent.
// - move, moveDiff, p2: one side changed a single-valued attribute in place, the other moved it
//   (and changed it, or not): "Take mine" said it twice, the engine kept the later value with one
//   `attr_overwrite` warning (moves.ts, refine.ts).
// - rj: a resource added at the top level by one side and inside another resource by the other:
//   Take theirs put it at the top level, so `allocate rev` stopped covering it (dupes.ts).
// - alloc: a declaration taken off a run's end was emitted after the run's conflict: Take theirs
//   used the resource before its declaration, error `resource_id_expected` (ends.ts).
// - sharedFix (nightly 2026-12-10, tests/fixtures/merge/shared-fix): a parent and its child
//   renamed, and one `removeAttr note` made by both sides that fixes one of the base's two
//   `attr_overwrite` warnings; the clean merge keeps the other one, as each side does.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { ScheduleResult } from '../../src/engine/protocol';
import { merge1, resolveEach } from '../../src/lib/tjp/merge/testing';
import { REPO } from '../golden/corpus';

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;

const TWICE = new Set([
	'attr_overwrite',
	'multiple_durations',
	'task_depend_multi',
	'marco_redefinition',
	'task_exists',
	'resource_exists',
	'account_exists',
]);

const H = 'project p "P" 2027-01-04 +3m\nflags a, f\nresource dev "Dev"\n';
const T = (body: string): string => `${H}task t "T" {\n  effort 1d\n  allocate dev\n${body}}\n`;
const task = (id: string, body: string): string => `task ${id} "${id}" {\n${body}}\n`;
const u = task('u', '  effort 1d\n  allocate dev\n');
const rev = `${H}resource rev "Rev" {\n  resource a "A"\n}\ntask t "T" {\n  effort 1d\n  allocate rev\n}\n`;

const EOF = 'project p "P" 2027-01-04 +1m';
const eofTask = (id: string, effort: string): string =>
	`\ntask ${id} "${id}" {\n  duration ${effort}\n}`;

const fixture = (name: string): string =>
	fs.readFileSync(path.join(REPO, 'tests/fixtures/merge/shared-fix', `${name}.tjp`), 'utf8');

const CASES: Record<string, readonly [string, string, string]> = {
	sharedFix: [fixture('base'), fixture('ours'), fixture('theirs')],
	// Round 6: a side deleted the last block of a file without a final line break.
	// The review's shape: the deleting side holds no task (its own `no_tasks`), and a joined
	// line reads `+1mtask a` (one bad duration).
	eofDeleted: [EOF + eofTask('a', '3d'), EOF + eofTask('a', '5d'), EOF],
	eofAfterTask: [
		EOF + eofTask('b', '1d') + eofTask('a', '3d'),
		EOF + eofTask('b', '1d') + eofTask('a', '5d'),
		EOF + eofTask('b', '1d'),
	],
	eofAppended: [
		EOF + eofTask('t', '1d') + eofTask('z', '1d'),
		EOF + eofTask('t', '1d') + eofTask('z', '1d') + eofTask('w', '2d'),
		EOF + eofTask('t', '1d'),
	],
	move: [
		T('  note "n"\n  flags a\n'),
		T('  note "k"\n  flags a\n'),
		T('  flags a\n  note "k"\n  flags f\n'),
	],
	moveDiff: [
		T('  priority 300\n  flags a\n'),
		T('  priority 700\n  flags a\n'),
		T('  flags a\n  priority 900\n  flags f\n'),
	],
	p2: [
		T('  note "n"\n  priority 300\n  flags a\n'),
		T('  flags f\n  note "n"\n  priority 300\n  flags a\n'),
		T('  flags a\n  note "k"\n'),
	],
	rj: [
		rev,
		rev.replace('task t', 'resource joe "Joe"\ntask t'),
		rev.replace('  resource a "A"\n', '  resource a "A"\n  resource joe "Joe K"\n'),
	],
	// Round 6: theirs also edits a resource between the two places; it stays merged.
	rjBetween: [
		rev.replace('task t', 'resource b "B"\ntask t'),
		rev.replace('task t', 'resource b "B"\nresource joe "Joe"\ntask t'),
		rev
			.replace('  resource a "A"\n', '  resource a "A"\n  resource joe "Joe K"\n')
			.replace('task t', 'resource b "Bee"\ntask t'),
	],
	// Round 6 review: two resources each side added at its own level; every pick declared kim
	// twice (`resource_exists`) when the second pair lay inside the first's span.
	twoRes: [
		rev.replace('task t', 'resource b "B"\ntask t'),
		rev.replace('task t', 'resource b "B"\nresource joe "Joe"\nresource kim "Kim"\ntask t'),
		rev
			.replace(
				'  resource a "A"\n',
				'  resource a "A"\n  resource joe "Joe K"\n  resource kim "Kim K"\n',
			)
			.replace('task t', 'resource b "B"\ntask t'),
	],
	alloc: [
		`${H}resource a "A"\n${task('t', '  effort 1d\n  allocate dev\n')}${u}`,
		`${H}resource a "A"\n${task('t2', '  effort 1d\n  allocate a\n')}resource r "R"\n${u}`,
		`${H}resource r "R"\nresource a "A"\n${task('t', '  effort 3d\n  allocate r\n')}${u}`,
	],
};

let engine: Engine;
let revision = 0;
const schedule = (text: string): ScheduleResult =>
	engine.schedule({
		files: { 'plan.tjp': text },
		entry: 'plan.tjp',
		revision: ++revision,
		options: {},
	}) as ScheduleResult;

const twice = (r: ScheduleResult): Map<string, number> => {
	const out = new Map<string, number>();
	for (const m of r.messages) if (TWICE.has(m.id)) out.set(m.id, (out.get(m.id) ?? 0) + 1);
	return out;
};
const errors = (r: ScheduleResult): string[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal').map((m) => m.id);
const parents = (r: ScheduleResult): Map<string, string | null> =>
	new Map(r.resources.map((x) => [x.id, x.parent]));

describe('the review round 5 merges schedule (engine)', { timeout: 300_000 }, () => {
	beforeAll(async () => {
		if (!fs.existsSync(path.join(REPO, 'public/engine/manifest.json'))) {
			throw new Error('public/engine is missing: run npm run build:engine first');
		}
		engine = await bootNodeEngine({ log: () => {} });
	}, 120_000);

	for (const [name, [o, a, b]] of Object.entries(CASES)) {
		it(`${name}: every resolution schedules, says nothing twice, keeps each side's parents`, () => {
			const sides = { ours: schedule(a), theirs: schedule(b) };
			// No error beyond what a side has on its own (a side may hold no task).
			const known = new Set([...errors(sides.ours), ...errors(sides.theirs)]);
			for (const [x, y, label] of [
				[a, b, 'ab'],
				[b, a, 'ba'],
			] as const) {
				const m = merge1(o, x, y);
				const outs: Array<[string, string]> =
					m.conflicts.length === 0
						? [['clean', m.files.get('plan.tjp') ?? '']]
						: (['ours', 'theirs'] as const).map((t) => [
								t,
								resolveEach(m, t).get('plan.tjp') ?? '',
							]);
				for (const [take, text] of outs) {
					const why = `${name} ${label} ${take}:\n${text}`;
					const r = schedule(text);
					expect(
						errors(r).filter((e) => !known.has(e)),
						why,
					).toEqual([]);
					const [ta, tb] = [twice(sides.ours), twice(sides.theirs)];
					for (const [id, n] of twice(r)) {
						expect(n, `${why}\n${id}`).toBeLessThanOrEqual(
							Math.max(ta.get(id) ?? 0, tb.get(id) ?? 0),
						);
					}
					if (take === 'clean') continue;
					// The side taken, in this order's terms: ours is x.
					const chosen = schedule(take === 'ours' ? x : y);
					const other = schedule(take === 'ours' ? y : x);
					const [pc, po, pr] = [parents(chosen), parents(other), parents(r)];
					for (const [id, parent] of pc) {
						if (po.has(id) && po.get(id) !== parent && pr.has(id)) {
							expect(pr.get(id), `${why}\n${id}`).toBe(parent);
						}
					}
				}
			}
		});
	}
});
