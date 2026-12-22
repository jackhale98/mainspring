// SPDX-License-Identifier: GPL-2.0-or-later
import type { ScheduleResult } from '../../engine/protocol';

/** The shown result's resources by id, for avatars: the plan's own order. */
export function resourceOrder(result: ScheduleResult | null): ReadonlyMap<string, number> {
	return new Map((result?.resources ?? []).map((r, i) => [r.id, i] as const));
}
