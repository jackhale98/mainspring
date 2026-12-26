// SPDX-License-Identifier: GPL-2.0-or-later
// The Reports view's session: one worker, one wish at a time, and nothing of one state of the plan shown
// as another's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineRequestError } from '../../engine/client';
import type { ReportsClient } from '../../engine/reports-client';
import type { ReportInfo, ReportMade, ReportsOpened } from '../../engine/reports-protocol';
import { ReportsSession, type ReportsPlan } from './reports.svelte';

interface Ask<T> {
	readonly what: unknown;
	readonly answer: (r: T) => void;
	readonly fail: (e: unknown) => void;
}
class Fake implements ReportsClient {
	ended = false;
	opens: Ask<ReportsOpened>[] = [];
	makes: Ask<ReportMade>[] = [];
	#ask<T>(list: Ask<T>[], what: unknown): Promise<T> {
		return new Promise((answer, fail) => list.push({ what, answer, fail }));
	}
	open = (what: unknown) => this.#ask(this.opens, what);
	make = (what: unknown) => this.#ask(this.makes, what);
	dispose = (): void => {
		this.ended = true;
		const gone = new EngineRequestError({ kind: 'internal', message: 'disposed' });
		for (const a of [...this.opens, ...this.makes]) a.fail(gone);
	};
}

const info = (id: string, extra = false): ReportInfo =>
	({
		id,
		name: id,
		title: null,
		kind: 'taskreport',
		formats: ['html'],
		extra,
	}) as unknown as ReportInfo;
const opened = (...reports: ReportInfo[]): ReportsOpened => ({
	ok: true,
	reports,
	messages: [],
	ms: 1,
});
const made = (text: string, format: 'html' | 'csv' = 'html'): ReportMade => ({
	files: [{ name: `x.${format}`, format, text }],
	messages: [],
	ms: 1,
});
const plan = (key: string, of = 'p'): ReportsPlan => ({
	key,
	plan: of,
	request: () => ({ files: { 'plan.tjp': key }, entry: 'plan.tjp', revision: 0 }),
	ready: { scenario: null, first: 'plan', days: 30, tasks: 1, costs: false },
});

let clients: Fake[];
let session: ReportsSession;
const settle = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	clients = [];
	session = new ReportsSession(() => {
		const c = new Fake();
		clients.push(c);
		return c;
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('the session of the Reports view', () => {
	it('reads the plan once, and makes a report once for each format', async () => {
		session.enter(plan('1'));
		const wish = session.make('a', ['html']);
		await settle();
		const [c] = clients;
		expect(c?.opens.map((o) => o.what)).toMatchObject([
			{ files: { 'plan.tjp': '1' }, entry: 'plan.tjp' },
		]);
		expect(session.making?.id).toBe('a');
		c?.opens[0]?.answer(opened(info('a')));
		await settle();
		expect(session.info('a')).not.toBeNull();
		c?.makes[0]?.answer(made('A'));
		expect(await wish).toBe(true);
		expect(session.making).toBeNull();
		expect(await session.make('a', ['html'])).toBe(true);
		const more = session.make('a', ['html', 'csv']);
		await settle();
		expect(c?.makes.map((m) => m.what)).toEqual([
			{ report: 'a', formats: ['html'] },
			{ report: 'a', formats: ['csv'] },
		]);
		c?.makes[1]?.answer(made('a;b', 'csv'));
		expect(await more).toBe(true);
		expect([session.file('a', 'html')?.text, session.file('a', 'csv')?.text]).toEqual(['A', 'a;b']);
	});

	it('shows the newest wish, and keeps what an older one still brings', async () => {
		session.enter(plan('1'));
		const first = session.make('a', ['html']);
		const second = session.make('b', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a'), info('b')));
		await settle();
		clients[0]?.makes[0]?.answer(made('A'));
		expect(await first).toBe(false);
		expect(session.making?.id).toBe('b');
		clients[0]?.makes[1]?.answer(made('B'));
		expect(await second).toBe(true);
		expect(session.file('a', 'html')?.text).toBe('A');
	});

	it('forgets what was made when the plan is read anew, also a late answer', async () => {
		session.enter(plan('1'));
		const old = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a')));
		await settle();
		session.chosen = 'a';
		session.enter(plan('1'));
		expect(clients[0]?.opens).toHaveLength(1);
		session.enter(plan('2'));
		clients[0]?.makes[0]?.answer(made('of 1'));
		expect(await old).toBe(false);
		expect(session.file('a', 'html')).toBeNull();
		expect(session.key).toBe('2');
		expect(session.chosen).toBe('a');
		// Another plan has other reports.
		session.enter(plan('1', 'other'));
		expect(session.chosen).toBeNull();
	});

	it('ends the worker on Cancel, without a word about it, and starts another for the next wish', async () => {
		session.enter(plan('1'));
		const wish = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a')));
		await settle();
		session.close();
		expect(await wish).toBe(false);
		expect([session.making, session.problem, clients[0]?.ended]).toEqual([null, null, true]);
		const next = session.make('a', ['html']);
		await settle();
		clients[1]?.opens[0]?.answer(opened(info('a')));
		await settle();
		clients[1]?.makes[0]?.answer(made('A'));
		expect(await next).toBe(true);
	});

	it('says why there is no report, and tries again with a new worker after a crash', async () => {
		session.enter(plan('1'));
		await settle();
		const messages = [
			{ level: 'error', id: 'x', text: 'Unexpected token' },
		] as unknown as ReportsOpened['messages'];
		clients[0]?.opens[0]?.answer({ ok: false, reports: [], messages, ms: 1 });
		await settle();
		expect(session.problem).toEqual({ kind: 'plan', message: 'Unexpected token' });
		// Its reports are not none, but unknown; and asking again gets the same answer.
		expect(session.reports).toBeNull();
		expect(await session.make('a', ['html'])).toBe(false);
		expect(session.problem).toEqual({ kind: 'plan', message: 'Unexpected token' });
		expect(clients[0]?.opens).toHaveLength(1);

		session.update(plan('2'));
		const wish = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[1]?.answer(opened(info('a')));
		await settle();
		clients[0]?.makes[0]?.answer({ files: [], messages, ms: 1 });
		expect(await wish).toBe(false);
		expect(session.problem).toEqual({ kind: 'report', message: 'Unexpected token' });

		const again = session.make('a', ['html']);
		await settle();
		clients[0]?.dispose();
		expect(await again).toBe(false);
		expect(session.problem?.kind).toBe('engine');
		void session.make('a', ['html']);
		await settle();
		expect(clients).toHaveLength(2);
	});

	it('lets the worker go a while after the view has gone, and keeps what it made', async () => {
		session.enter(plan('1'));
		const wish = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a')));
		await settle();
		clients[0]?.makes[0]?.answer(made('A'));
		await wish;
		session.leave();
		await vi.advanceTimersByTimeAsync(10_000);
		session.enter(plan('1'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(clients[0]?.ended).toBe(false);
		session.leave();
		await vi.advanceTimersByTimeAsync(31_000);
		expect(clients[0]?.ended).toBe(true);
		expect(session.file('a', 'html')?.text).toBe('A');
	});
});
