// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What is ticked in a review (updates-state.svelte.ts): the ticks a review starts with, those set by
// hand, one day for one task, and a size that changes with the days. The way from a link into the text
// is tests/e2e/ask-updates.spec.ts; the offers themselves are lib/updates/review.engine.test.ts.
import { afterEach, expect, it } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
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
		offer('note', { ticked: false }),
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
