// SPDX-License-Identifier: GPL-2.0-or-later
// Properties of addBooking and removeBooking on the golden plans and the T16 fixtures (phase-1.md 9.3,
// text only; bookings.engine.test.ts schedules results). Random work of random people on random tasks,
// three edits in a row and then a removal, each of which
// - changes text only in the task's declaration, or in the line of the booking it removes (P1);
// - leaves no more error nodes than before (P2);
// - leaves the person's recorded time on the task as it was plus the days asked for, with every other
//   booking and statement as it was, and never two bookings of one person at one time (P3);
// - is undone byte for byte (P6).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createTimeZoneHost } from '../../../engine/timezone';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import { createWorkspace } from '../../workspace/workspace';
import { buildIndex, type BookingSite, type SymbolIndex } from '../index';
import { syntaxIssues } from '../tree';
import { applyIntent } from './apply';
import './bookings';
import { linkCorpora } from './links-testing';
import { textsAfter } from './testing';
import type { EditIntent, IntentOf, RefusalReason } from './types';

const ZONES = createTimeZoneHost();
const index = (snap: WorkspaceSnapshot): SymbolIndex =>
	buildIndex(snap, undefined, { cache: null, zones: ZONES });
const CORPUS = linkCorpora()
	.filter((c) => c.tasks.length > 0 && c.resources.length > 0 && c.tasks.length < 400)
	.map((c) => ({ ...c, index: index(c.snap) }));
const RUNS = Number(process.env['BOOKING_RUNS'] ?? 150);
const SEED = Number(process.env['BOOKING_SEED'] ?? process.env['FC_SEED'] ?? 1212);
const HOUR = 3600;

interface Plan {
	readonly snap: WorkspaceSnapshot;
	readonly index: SymbolIndex;
}
type Add = IntentOf<'addBooking'>;

const errors = (s: WorkspaceSnapshot): number =>
	[...s.files.values()].reduce((n, f) => n + syntaxIssues(f.tree, f.text).length, 0);

const top = (i: SymbolIndex): string => i.scenarios[0]?.id ?? 'plan';
const keyOf = (i: SymbolIndex, b: BookingSite): string =>
	`${b.scenario ?? top(i)} ${b.resource} ${b.task}`;

/** The hours recorded, per scenario, person and task; a slot of a person twice is counted twice. */
function hours({ index: i }: Plan): Map<string, number[]> {
	const out = new Map<string, number[]>();
	for (const b of i.bookings) {
		const list = out.get(keyOf(i, b)) ?? [];
		out.set(keyOf(i, b), list);
		for (const iv of b.intervals ?? []) for (let t = iv.start; t < iv.end; t += HOUR) list.push(t);
	}
	for (const [k, list] of out) {
		if (list.length === 0) out.delete(k);
		else list.sort((a, b) => a - b);
	}
	return out;
}

/** Every statement but the task's bookings, as text. */
function rest({ snap, index: i }: Plan): string[] {
	const out: string[] = [];
	for (const s of [...i.tasks.values(), ...i.resources.values()]) {
		out.push(s.id);
		for (const a of s.attrs) {
			const t = snap.files.get(a.statement.file)?.text;
			if (a.keyword !== 'booking') out.push(t?.sliceString(a.statement.from, a.statement.to) ?? '');
		}
	}
	return out;
}

/** Applies one intent, checks P1, P2 and P6, and gives the plan after it or the reason. */
function step(p: Plan, intent: EditIntent & { task: string }): Plan | string {
	const r = applyIntent(p.snap, p.index, intent);
	if (r.status !== 'edit') return r.reason;
	const sym = p.index.tasks.get(intent.task);
	expect(Object.keys(r.edit.changes)).toHaveLength(1);
	for (const [file, cs] of Object.entries(r.edit.changes)) {
		const before = p.snap.files.get(file)?.text;
		if (!before || !sym) throw new Error(file);
		cs.iterChanges((from, to) => {
			// A booking to remove may be in the person's body.
			const own = intent.type === 'removeBooking' ? [intent.booking] : [];
			const home = [sym.decl.block, ...sym.supplements.map((s) => s.block), ...own].some(
				(b) =>
					b.file === file && before.lineAt(b.from).from <= from && to <= before.lineAt(b.to).to + 2,
			);
			expect(home).toBe(true);
		});
		expect(r.edit.inverse[file]?.apply(cs.apply(before)).toString()).toBe(before.toString());
	}
	const files = textsAfter(p.snap, r);
	const snap = createWorkspace({ entry: p.snap.entry, files }).snapshot();
	const next = { snap, index: index(snap) };
	expect(errors(snap)).toBeLessThanOrEqual(errors(p.snap));
	expect(rest(next)).toEqual(rest(p));
	return next;
}

/** Reasons a random day on a random task may have. */
const EXPECTED: ReadonlySet<string> = new Set<RefusalReason | 'already-set'>([
	'already-set',
	'text-only',
	'macro-in-body',
	'syntax-error',
	'booking-person-later',
	'booking-outside-group',
	'shared-declaration',
	'unsupported-form',
	'unknown-target',
	'inherits-bookings',
	'booking-group',
	'booking-container',
	'booking-milestone',
	'booking-alap',
	'booking-effort-set',
	'booking-no-end',
	'booking-overlap',
	'booking-future',
	'booking-before-start',
	'booking-outside',
	'booking-resolution',
]);

describe('recording work on the corpora', () => {
	it('is local and invertible, still parses, and adds exactly the days asked for', () => {
		const counts = new Map<string, number>();
		const count = (r: Plan | string): void => {
			const k = typeof r === 'string' ? r : 'edit';
			counts.set(k, (counts.get(k) ?? 0) + 1);
		};
		const work = fc.record({
			day: fc.integer({ min: -1, max: 12 }),
			days: fc.integer({ min: 1, max: 3 }),
			hour: fc.constantFrom(0, 0, 0, 9, 13),
			duration: fc.boolean(),
			scenario: fc.nat(3),
		});
		fc.assert(
			fc.property(
				fc.nat(CORPUS.length - 1),
				fc.nat(),
				fc.nat(),
				fc.array(work, { minLength: 3, maxLength: 3 }),
				(c, t, r, list) => {
					const plan = CORPUS[c];
					if (!plan) return;
					let p: Plan = plan;
					// Leaves and people first, or most draws are refused for a group.
					const leaves = plan.tasks.filter((id) => p.index.tasks.get(id)?.children.length === 0);
					const people = plan.resources.filter(
						(id) => p.index.resources.get(id)?.children.length === 0,
					);
					const task = (leaves.length > 0 ? leaves : plan.tasks)[
						t % (leaves.length || 1)
					] as string;
					const resource = (people.length > 0 ? people : plan.resources)[
						r % (people.length || 1)
					] as string;
					const zero = p.index.project?.start ?? 0;
					for (const w of list) {
						const day = (n: number): string => {
							const d = new Date((zero + n * 86400) * 1000).toISOString().slice(0, 10);
							return w.hour ? `${d}-${String(w.hour).padStart(2, '0')}:00` : d;
						};
						const sc = p.index.scenarios[w.scenario]?.id ?? null;
						const intent: Add = {
							type: 'addBooking',
							task,
							resource,
							start: day(w.day),
							end: w.duration ? `+${w.days}d` : day(w.day + w.days),
							scenario: sc,
						};
						const before = hours(p);
						const next = step(p, intent);
						count(next);
						if (typeof next === 'string') {
							expect(EXPECTED).toContain(next);
							continue;
						}
						const after = hours(next);
						const key = `${sc ?? top(p.index)} ${resource} ${task}`;
						const [was, now] = [before.get(key) ?? [], after.get(key) ?? []];
						before.delete(key);
						after.delete(key);
						expect(after).toEqual(before);
						const added = now.filter((h) => !was.includes(h));
						expect(now).toHaveLength(was.length + added.length);
						expect(new Set(now).size).toBe(now.length);
						// Whole days, an hour more or less where the clock changes or the frame cuts one.
						expect(Math.abs(added.length - w.days * 24)).toBeLessThanOrEqual(14);
						const run = (added.at(-1) ?? 0) - (added[0] ?? 0);
						expect(run).toBe((added.length - 1) * HOUR);
						p = next;
					}
					const site = p.index.bookings.filter((b) => b.task === task && !b.textOnly).at(-1);
					if (!site) return;
					const booking = site.intervals?.[0]?.at ?? site.statement;
					const basedOn = p.index.version;
					const gone = step(p, { type: 'removeBooking', task, booking, basedOn });
					if (typeof gone === 'string') return expect(EXPECTED).toContain(gone);
					const total = (x: Plan): number => [...hours(x).values()].flat().length;
					const iv = site.intervals?.[0];
					const size = iv ? Math.ceil((iv.end - iv.start) / HOUR) : 0;
					expect(total(gone)).toBe(total(p) - size);
				},
			),
			{ numRuns: RUNS, seed: SEED },
		);
		expect(counts.get('edit') ?? 0).toBeGreaterThan(RUNS / 5);
	}, 120_000);
});
