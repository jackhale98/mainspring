// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { maxMainThreadTask, tasksOfMarks, traceEventsOf, type TraceEvent } from './trace-max-task';

const main = (pid: number, tid: number): TraceEvent => ({
	ph: 'M',
	name: 'thread_name',
	pid,
	tid,
	args: { name: 'CrRendererMain' },
});
const task = (
	pid: number,
	tid: number,
	ts: number,
	dur: number,
	tdur?: number,
	name = 'RunTask',
): TraceEvent => ({
	ph: 'X',
	name,
	pid,
	tid,
	ts,
	dur,
	...(tdur === undefined ? {} : { tdur }),
});

describe('maxMainThreadTask', () => {
	it('finds the longest task on the main thread, in ms', () => {
		const r = maxMainThreadTask({
			traceEvents: [main(1, 1), task(1, 1, 0, 2000, 1500), task(1, 1, 5000, 30000, 4000)],
		});
		expect(r).toMatchObject({
			maxMs: 30,
			maxCpuMs: 4,
			longestCpuMs: 4,
			taskCount: 2,
			startUs: 5000,
		});
	});

	it('ignores other threads, even longer ones, and non-task events', () => {
		const r = maxMainThreadTask([
			main(1, 1),
			task(1, 1, 0, 1000, 900),
			task(1, 2, 0, 900000, 900000),
			{ ph: 'X', name: 'FunctionCall', pid: 1, tid: 1, ts: 0, dur: 800000 },
			{ ph: 'B', name: 'RunTask', pid: 1, tid: 1, ts: 0 },
		]);
		expect(r.maxMs).toBe(1);
	});

	it('accepts the ThreadControllerImpl::RunTask name', () => {
		const r = maxMainThreadTask([
			main(1, 1),
			task(1, 1, 0, 7000, 100, 'ThreadControllerImpl::RunTask'),
		]);
		expect(r.maxMs).toBe(7);
	});

	it('picks the renderer main thread with the most tasks', () => {
		const r = maxMainThreadTask([
			main(1, 1),
			main(2, 5),
			task(1, 1, 0, 99000),
			task(2, 5, 0, 1000),
			task(2, 5, 2000, 2000),
			task(2, 5, 5000, 3000),
		]);
		expect(r).toMatchObject({ pid: 2, tid: 5, taskCount: 3, maxMs: 3 });
	});

	it('counts only tasks starting at or after `since`', () => {
		const events = [main(1, 1), task(1, 1, 100, 40000), task(1, 1, 200, 5000)];
		expect(maxMainThreadTask(events, 200).maxMs).toBe(5);
		expect(maxMainThreadTask(events, 0).maxMs).toBe(40);
	});

	it('reports a missing tdur as null, never as 0', () => {
		const r = maxMainThreadTask([main(1, 1), task(1, 1, 0, 9000)]);
		expect(r.maxCpuMs).toBeNull();
		expect(r.longestCpuMs).toBeNull();
		const mixed = maxMainThreadTask([
			main(1, 1),
			task(1, 1, 0, 9000),
			task(1, 1, 10000, 2000, 1000),
		]);
		expect(mixed.maxCpuMs).toBe(1);
		expect(mixed.longestCpuMs).toBeNull();
	});

	it('returns zeros for a trace without main-thread tasks', () => {
		expect(maxMainThreadTask([])).toMatchObject({ maxMs: 0, taskCount: 0, pid: null });
	});

	it('rejects input that is not a trace', () => {
		expect(() => traceEventsOf({})).toThrow(/traceEvents/);
		expect(() => traceEventsOf(null)).toThrow(/traceEvents/);
	});
});

describe('tasksOfMarks', () => {
	const mark = (pid: number, tid: number, ts: number, name: string): TraceEvent => ({
		ph: 'R',
		name,
		pid,
		tid,
		ts,
	});
	const inner = (ts: number, dur: number, name: string): TraceEvent => ({
		ph: 'X',
		name,
		pid: 1,
		tid: 1,
		ts,
		dur,
	});

	it('gives the main-thread task that holds each mark, in order, and its largest event', () => {
		const r = tasksOfMarks(
			[
				main(1, 1),
				task(1, 1, 0, 10_000, 9_000),
				task(1, 1, 20_000, 48_000, 47_000),
				inner(20_100, 45_000, 'FunctionCall'),
				inner(20_200, 1_000, 'MinorGC'),
				mark(1, 1, 21_000, 'put'),
				mark(1, 1, 5_000, 'key'),
				mark(1, 1, 30_000, 'other'),
			],
			['key', 'put'],
		);
		expect(r).toEqual([
			{ mark: 'key', task: 'RunTask', startUs: 0, taskMs: 10, taskCpuMs: 9, what: 'none' },
			{
				mark: 'put',
				task: 'RunTask',
				startUs: 20_000,
				taskMs: 48,
				taskCpuMs: 47,
				what: 'FunctionCall 45.0 ms',
			},
		]);
	});

	it('says so when no main-thread task holds a mark, and ignores marks on other threads', () => {
		const r = tasksOfMarks(
			[main(1, 1), task(1, 1, 0, 1_000), mark(1, 1, 5_000, 'put'), mark(2, 2, 500, 'put')],
			['put'],
		);
		expect(r).toEqual([
			{ mark: 'put', task: null, startUs: null, taskMs: null, taskCpuMs: null, what: 'none' },
		]);
	});

	it('takes a microtask checkpoint that runs outside any task as the holder', () => {
		const r = tasksOfMarks(
			[
				main(1, 1),
				task(1, 1, 0, 1_000),
				inner(2_000, 58_000, 'BlinkScheduler_PerformMicrotaskCheckpoint'),
				inner(2_100, 50_000, 'FunctionCall'),
				mark(1, 1, 3_000, 'put'),
			],
			['put'],
		);
		expect(r).toEqual([
			{
				mark: 'put',
				task: 'BlinkScheduler_PerformMicrotaskCheckpoint',
				startUs: 2_000,
				taskMs: 58,
				taskCpuMs: null,
				what: 'FunctionCall 50.0 ms',
			},
		]);
	});
});
