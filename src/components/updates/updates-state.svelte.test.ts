// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What is ticked in a review (updates-state.svelte.ts): the ticks a review starts with, those set by
// hand, one day for one task, and a size that changes with the days. The way from a link into the text
// is tests/e2e/ask-updates.spec.ts; the offers themselves are lib/updates/review.engine.test.ts.
import { Blob as NodeBlob } from 'node:buffer';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { manipulation } from '../../lib/gantt/intents-testing';
import type { AppState } from '../../lib/state/app.svelte';
import { readRounds } from '../../lib/updates/round';
import type { Offer, Review, TaskReview } from '../../lib/updates/review';
import { UpdatesState } from './updates-state.svelte';

const offer = (kind: Offer['kind'], more: Partial<Offer> = {}): Offer => ({
	kind,
	intents: [{ type: 'removeTask', task: 't' } as unknown as Offer['intents'][number]],
	from: null,
	to: kind,
	refused: null,
	affects: [],
	ticked: true,
	...more,
});
const task = (ref: number, offers: Offer[]): TaskReview => ({
	ref,
	task: `t${ref}`,
	name: `Task ${ref}`,
	group: '',
	answer: {
		ref,
		was: null,
		complete: 50,
		status: 'on-track',
		left: null,
		end: null,
		note: '',
		days: [],
	},
	now: null,
	changedSince: false,
	notSent: false,
	offers,
});

let stop = (): void => undefined;
afterEach(() => stop());
function reviewing(tasks: TaskReview[]): UpdatesState {
	const app = { planKey: 'one', run: null, index: null, workspace: null } as unknown as AppState;
	let u!: UpdatesState;
	stop = $effect.root(() => {
		u = new UpdatesState(app);
	});
	u.review = {
		reply: { round: 1, person: 1, at: 1, note: '', answers: [] },
		person: { id: 'ana', name: 'Ana' },
		standing: 'new',
		tasks,
	} satisfies Review;
	return u;
}

it('counts what is ticked, and what cannot be written never', () => {
	const t = task(1, [
		offer('progress'),
		offer('status', { ticked: false }),
		offer('size', { refused: 'No.' }),
	]);
	const u = reviewing([t]);
	expect(u.count).toBe(1);
	u.tick(t, t.offers[1]!, true);
	expect(u.count).toBe(2);
	u.tick(t, t.offers[0]!, false);
	expect(u.count).toBe(1);
});

it('records a day for one task: ticking it for another takes it from the first', () => {
	const a = task(1, [offer('days', { spans: [[10, 20]] })]);
	const b = task(2, [offer('days', { spans: [[15, 30]], ticked: false })]);
	const u = reviewing([a, b]);
	expect(u.clash(b, b.offers[0]!)).toBe('Task 1');
	u.tick(b, b.offers[0]!, true);
	expect(u.count).toBe(1);
	expect(u.clash(a, a.offers[0]!)).toBe('Task 2');
});

it('offers the size that belongs to the days while they are ticked', () => {
	const t = task(1, [
		offer('days', { spans: [[10, 20]] }),
		offer('size', { to: 'without', withDays: offer('size', { to: 'with' }) }),
	]);
	const u = reviewing([t]);
	const size = () => u.offers(t).find((o) => o.offer.kind === 'size')?.offer.to;
	expect(size()).toBe('with');
	u.tick(t, t.offers[0]!, false);
	expect(size()).toBe('without');
});

/** The state on a real plan and its schedule, as the app has them. */
const fx = manipulation();
function opened(planKey: string) {
	const dispatch = vi.fn(() => Promise.resolve({ status: 'applied' }));
	const app = $state({
		planKey,
		readOnly: false,
		updatesAsk: { reply: null } as { reply: string | null } | null,
		run: { lastGood: { result: fx.result } },
		index: fx.index,
		scenarios: { writes: null },
		workspace: { snapshot: () => fx.snap },
		edits: { dispatch },
	});
	let u!: UpdatesState;
	stop = $effect.root(() => {
		u = new UpdatesState(app as unknown as AppState);
	});
	const now = (iso: string): void => {
		const project = { ...fx.result.project!, now: iso };
		app.run = { lastGood: { result: { ...fx.result, project } } };
	};
	return { app, u, now, dispatch };
}
beforeEach(() => {
	localStorage.clear();
	// jsdom's has no `stream`.
	vi.stubGlobal('Blob', NodeBlob);
});
afterEach(() => vi.unstubAllGlobals());

it('gives a round its number for one plan and one status date', async () => {
	const { app, u, now } = opened('one');
	const ask = async (): Promise<number | undefined> => {
		flushSync();
		const p = await vi.waitFor(() => {
			const found = u.rows.find((r) => u.links.get(r.person.id));
			if (!found) throw new Error('no link yet');
			return found.person;
		});
		u.asked(p);
		return readRounds(localStorage, app.planKey)[0]?.round;
	};
	now('2026-03-09T00:00');
	const first = await ask();
	expect(await ask()).toBe(first);
	now('2026-03-16T00:00');
	const second = await ask();
	expect(second).not.toBe(first);
	expect(readRounds(localStorage, 'one').map((r) => r.round)).toEqual([second, first]);
	app.planKey = 'two';
	expect([first, second]).not.toContain(await ask());
});

/** A review of a reply to the round just asked, with one change ticked. */
async function reviewed(o: ReturnType<typeof opened>): Promise<void> {
	o.u.reply = { round: 1, person: 1, at: 1, note: '', answers: [] };
	flushSync();
	await vi.waitFor(() => expect(o.u.review).not.toBeNull());
	o.u.review = { ...o.u.review!, tasks: [task(1, [offer('status')])] };
}

it('writes nothing to a plan that changed since the review', async () => {
	const o = opened('one');
	await reviewed(o);
	o.now('2026-03-16T00:00');
	expect(await o.u.take()).toBe(false);
	expect([o.u.failed, o.dispatch.mock.calls.length]).toEqual(['changed', 0]);
	await reviewed(o);
	expect(await o.u.take()).toBe(true);
	expect(o.dispatch).toHaveBeenCalledOnce();
});

it('knows whose reply it is once a plan is open', () => {
	const people = [{ id: 'ana', name: 'Ana', tasks: [], taken: null }];
	localStorage.setItem('mainspring.updates.ws:a', JSON.stringify([{ round: 1, day: 1, people }]));
	const { app, u } = opened('');
	u.reply = { round: 1, person: 1, at: 1, note: '', answers: [] };
	expect(u.elsewhere).toBeNull();
	app.planKey = 'two';
	expect(u.elsewhere).toBe('ws:a');
	app.planKey = 'ws:a';
	expect(u.elsewhere).toBeNull();
});
