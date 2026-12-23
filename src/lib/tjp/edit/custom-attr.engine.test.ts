// SPDX-License-Identifier: GPL-2.0-or-later
// setCustomAttr and addTask's `custom` and `people` against the wasm engine (phase-5.md 5.4), booted in
// Node by engine/golden/run-wasm.mjs:
// - every header form the declaration is written into is read by TaskJuggler without an error, and the
//   new task is scheduled with its person booked;
// - a link changes no schedule: on golden plans, results equal apart from source lines and timings.
// Needs the built engine (npm run build:engine); skipped without it unless TJP_EDIT_ENGINE=1.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bootNodeEngine, loadCorpus, planRequest } from '../../../../engine/golden/run-wasm.mjs';
import { normalized } from '../../../../tests/fidelity/p4-compare';
import { ROOT } from '../../../../tests/grammar/corpus';
import type { ScheduleRequest, ScheduleResult } from '../../../engine/protocol';
import { createTimeZoneHost } from '../../../engine/timezone';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex } from '../index';
import { applyIntent } from './apply';
import { textsAfter } from './testing';
import type { CustomDecl, CustomValue, EditIntent } from './types';

const ENGINE = path.join(ROOT, 'public/engine/manifest.json');
const REQUIRED = process.env['TJP_EDIT_ENGINE'] === '1';
const ZONES = createTimeZoneHost();

// The first test boots the engine, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 120_000 });

type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let revision = 0;
let booted: Promise<Engine> | null = null;
const engine = (): Promise<Engine> => (booted ??= bootNodeEngine({ log: () => {} }));
const schedule = (e: Engine, req: ScheduleRequest): ScheduleResult =>
	e.schedule({ ...req, revision: ++revision });
const errorsOf = (r: ScheduleResult): unknown[] =>
	r.messages.filter((m) => m.level === 'error' || m.level === 'fatal');

function edited(req: ScheduleRequest, intent: EditIntent): ScheduleRequest | string {
	const snap = createWorkspace({ entry: req.entry, files: req.files }).snapshot();
	const index = buildIndex(snap, undefined, { cache: null, zones: ZONES });
	const r = applyIntent(snap, index, intent);
	return r.status === 'edit' ? { ...req, files: textsAfter(snap, r) } : r.reason;
}

const DECL: CustomDecl = { id: 'Issue', name: 'Issue', type: 'reference' };
const LINK: CustomValue = { type: 'reference', url: 'https://x/12?a=1&b=[2]', label: '#12 "x" ]' };
const HEAD = 'project p "P" 2026-01-05 +6m';
const HEADERS: Readonly<Record<string, string>> = {
	'no body': HEAD,
	'a body': `${HEAD} {\n  timezone "UTC"\n}`,
	'a one-line body': `${HEAD} { timezone "UTC" }`,
	'an extend of the same kind': `${HEAD} {\n  extend task {\n    text X "X"\n  }\n}`,
	'an extend of the other kind': `${HEAD} {\n  extend resource { text X "X" }\n}`,
	'an extend without a body': `${HEAD} {\n  extend task\n}`,
	'the attribute declared': `${HEAD} {\n  extend task { reference Issue "Ticket" }\n}`,
	'two scenarios': `${HEAD} {\n  scenario plan "Plan" { scenario late "Late" }\n}`,
	'an extend in an included file': `${HEAD} {\n  include "head.tji"\n}`,
};

describe.skipIf(!REQUIRED && !fs.existsSync(ENGINE))('custom attributes on the engine', () => {
	const [any] = loadCorpus();
	const blank = any && (planRequest(any.plan, any.golden, 0) as ScheduleRequest);

	it.each(Object.keys(HEADERS))('a linked task is read and scheduled, header: %s', async (name) => {
		if (!blank) throw new Error('no golden plan');
		const files: Record<string, string> = {
			'plan.tjp': `${HEADERS[name]}\nresource ana "Ana"\ninclude "tasks.tji"\n`,
			'tasks.tji': 'task a "A" {\n  duration 1d\n}\n',
			...(name.includes('included') ? { 'head.tji': 'extend task {\n  text X "X"\n}\n' } : {}),
		};
		const added = edited(
			{ ...blank, entry: 'plan.tjp', files },
			{
				type: 'addTask',
				parent: null,
				index: 1,
				id: 'login',
				name: 'Fix the login page',
				attrs: [['effort', '2d']],
				people: ['ana'],
				custom: [{ decl: DECL, value: LINK }],
			},
		);
		if (typeof added === 'string') throw new Error(added);
		const both = edited(added, {
			type: 'setCustomAttr',
			kind: 'task',
			id: 'a',
			attr: 'Issue',
			value: LINK,
			declare: DECL,
		});
		if (typeof both === 'string') throw new Error(both);
		expect(
			Object.values(both.files)
				.join('')
				.match(/reference Issue/g),
		).toHaveLength(1);
		const r = schedule(await engine(), both);
		expect(errorsOf(r)).toEqual([]);
		expect(r.ok).toBe(true);
		expect(new Set(r.bookings.map((b) => `${b.task}:${b.resource}`))).toEqual(
			new Set(['login:ana']),
		);
	});

	it('a link on a task or a person changes no schedule (golden plans)', async () => {
		const e = await engine();
		let edits = 0;
		for (const [n, { plan, golden }] of loadCorpus().entries()) {
			if (!plan.id.startsWith('syn-') || n % 3 !== 0) continue;
			const req = planRequest(plan, golden, 0) as ScheduleRequest;
			const snap = createWorkspace({ entry: req.entry, files: req.files }).snapshot();
			const index = buildIndex(snap, undefined, { cache: null, zones: ZONES });
			const people = [...index.resources.keys()];
			const kind = n % 2 === 0 && people.length > 0 ? 'resource' : 'task';
			const id = (kind === 'task' ? [...index.tasks.keys()] : people).at(-1);
			if (id === undefined) continue;
			const after = edited(req, {
				type: 'setCustomAttr',
				kind,
				id,
				attr: 'FcLink',
				value: LINK,
				declare: { ...DECL, id: 'FcLink' },
			});
			if (typeof after === 'string') continue;
			edits++;
			expect(normalized(schedule(e, after), false), plan.id).toEqual(
				normalized(schedule(e, req), false),
			);
		}
		expect(edits).toBeGreaterThan(3);
	});
});
