// SPDX-License-Identifier: GPL-2.0-or-later
// `afterPaint` (edits-yield.ts; phase-2.md 7.3): the edit after a drop starts only after the next
// animation frame and one more task, so the frame holds nothing but the preview mark.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterPaint } from './edits-yield';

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
