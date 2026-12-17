// SPDX-License-Identifier: GPL-2.0-or-later
// The fake engine client's early outcomes (fake-engine-client.ts module comment): an outcome given
// before its request was sent is delivered when it is sent, and a send that skips such a revision
// fails at once, so a test cannot pass on an outcome that is never delivered (review, 2026-12-17).
import { describe, expect, it } from 'vitest';
import type { ScheduleRequest } from '../../../engine/protocol';
import { FakeEngineClient } from './fake-engine-client';

const request = (revision: number): ScheduleRequest => ({
	revision,
	entry: 'plan.tjp',
	files: { 'plan.tjp': 'project p "P" 2026-01-05 +1m\n' },
});

describe('FakeEngineClient early outcomes', () => {
	it('delivers an outcome given before its request was sent', async () => {
		const c = new FakeEngineClient();
		c.done(1);
		await expect(c.schedule(request(1))).resolves.toMatchObject({ status: 'done', latest: true });
		expect(c.open).toEqual([]);
	});

	it('fails a send that skips a revision an outcome was given for', () => {
		const c = new FakeEngineClient();
		c.done(1);
		expect(() => c.schedule(request(2))).toThrow(/revision 1, which was never sent/);
	});

	it('holds nothing for a cancel of a revision not sent, as the real client', async () => {
		const c = new FakeEngineClient();
		c.cancel(1);
		expect(c.cancelled).toEqual([1]);
		const two = c.schedule(request(2));
		c.done(2);
		await expect(two).resolves.toMatchObject({ status: 'done' });
	});
});
