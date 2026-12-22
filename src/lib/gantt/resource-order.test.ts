// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ScheduleResult } from '../../engine/protocol';
import { resourceOrder } from './resource-order';

describe('resourceOrder', () => {
	it('gives each resource its place in the plan, and nothing before a schedule', () => {
		const r = { resources: [{ id: 'dev' }, { id: 'dev.ana' }] } as unknown as ScheduleResult;
		expect([...resourceOrder(r)]).toEqual([
			['dev', 0],
			['dev.ana', 1],
		]);
		expect(resourceOrder(null).size).toBe(0);
	});
});
