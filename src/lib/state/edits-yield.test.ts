// SPDX-License-Identifier: GPL-2.0-or-later
// `afterPaint` (edits-yield.ts; phase-2.md 7.3): the edit after a drop starts only after the next
// animation frame and one more task, so the frame holds nothing but the preview mark.
// `afterFirstPaint`: at once after the first contentful paint, else as `afterPaint`.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterFirstPaint, afterPaint, type PaintTimeline } from './edits-yield';

afterEach(() => vi.unstubAllGlobals());

describe('afterPaint', () => {
	it('waits for the animation frame, then one more task', async () => {
		const frames: Array<() => void> = [];
		vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
		const tasks: Array<() => void> = [];
		const timers = {
			setTimeout: (f: () => void) => tasks.push(f),
			clearTimeout: () => undefined,
		};
		let done = false;
		void afterPaint(timers).then(() => (done = true));
		await Promise.resolve();
		expect(tasks).toHaveLength(0);
		frames[0]?.();
		expect(tasks).toHaveLength(1);
		await Promise.resolve();
		expect(done).toBe(false);
		tasks[0]?.();
		await Promise.resolve();
		expect(done).toBe(true);
	});

	it('is the task alone where there is no requestAnimationFrame', async () => {
		vi.stubGlobal('requestAnimationFrame', undefined);
		const tasks: Array<() => void> = [];
		const p = afterPaint({
			setTimeout: (f: () => void) => tasks.push(f),
			clearTimeout: () => undefined,
		});
		expect(tasks).toHaveLength(1);
		tasks[0]?.();
		await expect(p).resolves.toBeUndefined();
	});
});

describe('afterFirstPaint', () => {
	const timeline = (painted: boolean): PaintTimeline => ({
		getEntriesByName: (name: string) =>
			(painted && name === 'first-contentful-paint'
				? [{ name, startTime: 120 }]
				: []) as unknown as PerformanceEntryList,
	});
	const timers = (tasks: Array<() => void>) => ({
		setTimeout: (f: () => void) => tasks.push(f),
		clearTimeout: () => undefined,
	});

	it('resolves at once when the first contentful paint has happened', async () => {
		const frames: Array<() => void> = [];
		vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
		const tasks: Array<() => void> = [];
		await expect(afterFirstPaint(timers(tasks), timeline(true))).resolves.toBeUndefined();
		expect(frames).toHaveLength(0);
		expect(tasks).toHaveLength(0);
	});

	it('waits for the next frame and a task before the first paint, or without paint timing', async () => {
		for (const perf of [timeline(false), undefined, {} as PaintTimeline]) {
			const frames: Array<() => void> = [];
			vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
			const tasks: Array<() => void> = [];
			let done = false;
			void afterFirstPaint(timers(tasks), perf).then(() => (done = true));
			await Promise.resolve();
			expect(frames).toHaveLength(1);
			frames[0]?.();
			tasks[0]?.();
			await Promise.resolve();
			expect(done).toBe(true);
		}
	});
});
