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
	names: [...reports.map((r) => r.name), 'No file'],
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
		const early = session.make('b', ['html']);
		const first = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a'), info('b')));
		// Not begun when the next wish came, so it never is.
		expect(await early).toBe(false);
		await settle();
		const second = session.make('b', ['html']);
		await settle();
		expect(clients[0]?.makes).toHaveLength(2);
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
		clients[0]?.opens[0]?.answer({ ok: false, reports: [], names: [], messages, ms: 1 });
		await settle();
		expect(session.problem).toEqual({ kind: 'plan', report: null, message: 'Unexpected token' });
		// Its reports are not none, but unknown; and asking again gets the same answer.
		expect(session.reports).toBeNull();
		expect(await session.make('a', ['html'])).toBe(false);
		expect(session.problem).toEqual({ kind: 'plan', report: null, message: 'Unexpected token' });
		expect(clients[0]?.opens).toHaveLength(1);

		session.update(plan('2'));
		const wish = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[1]?.answer(opened(info('a')));
		await settle();
		clients[0]?.makes[0]?.answer({ files: [], messages, ms: 1 });
		expect(await wish).toBe(false);
		expect(session.problem).toEqual({ kind: 'report', report: 'a', message: 'Unexpected token' });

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

	it('has nothing of a plan once another is open, and lets a report for it go', async () => {
		session.enter(plan('1'));
		const wish = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a')));
		await settle();
		clients[0]?.makes[0]?.answer(made('A'));
		await wish;
		session.chosen = 'a';
		const long = session.make('a', ['csv']);
		await settle();
		// The next plan has errors, say: nothing else happens but this.
		session.forget();
		expect(await long).toBe(false);
		expect(clients[0]?.ended).toBe(true);
		const { of, key, chosen, reports, making, problem } = session;
		expect([of, key, chosen, reports, making, problem]).toEqual(Array(6).fill(null));
		expect([session.file('a', 'html'), session.info('a'), session.names]).toEqual([null, null, []]);
		// Opened again, its reports are made again: the text may be another by now.
		session.enter(plan('1'));
		await settle();
		expect(clients[1]?.opens).toHaveLength(1);
	});

	it('goes on reading the plan when a report is cancelled before that is done', async () => {
		session.enter(plan('1'));
		const wish = session.make('a', ['html']);
		await settle();
		session.cancel();
		expect(session.making).toBeNull();
		clients[0]?.opens[0]?.answer(opened(info('a')));
		expect(await wish).toBe(false);
		expect([session.reports?.length, clients[0]?.ended]).toEqual([1, false]);
		expect(session.names).toEqual(['a', 'No file']);
		const next = session.make('a', ['html']);
		await settle();
		session.cancel();
		expect(await next).toBe(false);
		expect(clients[0]?.ended).toBe(true);
	});

	it('tries again when the view comes back after the worker did not start', async () => {
		session.enter(plan('1'));
		await settle();
		clients[0]?.dispose();
		await settle();
		expect([session.problem?.kind, session.reports]).toEqual(['engine', null]);
		session.enter(plan('1'));
		await settle();
		clients[1]?.opens[0]?.answer(opened(info('a')));
		await settle();
		expect([session.problem, session.reports?.length]).toEqual([null, 1]);
	});

	it('asks for no page of a report that is only a file, also before the plan has been read', async () => {
		const file = { ...info('x'), kind: 'export', formats: ['tjp'] } as unknown as ReportInfo;
		session.enter(plan('1'));
		const page = session.make('x', ['html']);
		const gone = session.make('gone', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(file));
		expect([await page, await gone, session.problem, session.making]).toEqual([
			false,
			false,
			null,
			null,
		]);
		expect(clients[0]?.makes).toHaveLength(0);
		// Until it is read again, what is known of it holds.
		session.update(plan('2'));
		expect([session.reports, session.info('x')?.kind]).toEqual([null, 'export']);
	});

	it('goes on with a file while another report is looked at that is there already', async () => {
		session.enter(plan('1'));
		const light = session.make('light', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('light'), info('heavy')));
		await settle();
		clients[0]?.makes[0]?.answer(made('L'));
		await light;
		const file = session.make('heavy', ['csv']);
		await settle();
		expect(await session.make('light', ['html'])).toBe(true);
		expect(session.making?.id).toBe('heavy');
		clients[0]?.makes[1]?.answer(made('1;2', 'csv'));
		expect(await file).toBe(true);
		expect([session.file('heavy', 'csv')?.text, session.making]).toEqual(['1;2', null]);
	});

	it('knows a report without an id by its name when another one takes its number', async () => {
		const numbered = (id: string, name: string): ReportInfo => ({ ...info(id), name });
		session.enter(plan('1'));
		await settle();
		clients[0]?.opens[0]?.answer(
			opened(numbered('report1', 'Light'), numbered('report2', 'Heavy')),
		);
		await settle();
		session.chosen = 'report1';
		session.update(plan('2'));
		const wish = session.make('report1', ['html']);
		await settle();
		clients[0]?.opens[1]?.answer(
			opened(
				numbered('report1', 'Fresh'),
				numbered('report2', 'Light'),
				numbered('report3', 'Heavy'),
			),
		);
		await settle();
		expect([session.chosen, session.making?.id]).toEqual(['report2', 'report2']);
		expect(clients[0]?.makes[0]?.what).toEqual({ report: 'report2', formats: ['html'] });
		clients[0]?.makes[0]?.answer(made('L'));
		expect(await wish).toBe(true);
		expect(session.file('report2', 'html')?.text).toBe('L');
	});

	it('says which report an error is about', async () => {
		session.enter(plan('1'));
		const good = session.make('a', ['html']);
		await settle();
		clients[0]?.opens[0]?.answer(opened(info('a'), info('b')));
		await settle();
		clients[0]?.makes[0]?.answer(made('A'));
		await good;
		const bad = session.make('b', ['html']);
		await settle();
		clients[0]?.makes[1]?.answer({ files: [], messages: [], ms: 1 });
		expect(await bad).toBe(false);
		// The view shows it with that one only.
		expect(session.problem).toEqual({ kind: 'report', report: 'b', message: null });
	});
});
