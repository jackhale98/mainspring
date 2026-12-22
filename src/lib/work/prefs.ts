// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Work view remembers per plan in this browser (phase-5.md 5.1; ADR-0008 #3): the part shown
 * (My work or the board) and whose work it is. Never plan text; blocked or full storage and unknown
 * values mean "no preference" (state/storage.ts).
 */
import { readPref, writePref, type PrefStorage } from '../state/storage';
import type { WorkSegment } from './types';

export const WORK_SEGMENTS: readonly WorkSegment[] = ['mine', 'board'];
export const DEFAULT_WORK_SEGMENT: WorkSegment = 'mine';

export const workSegmentKey = (plan: string): string => `mainspring.work.${plan}`;
export const workPersonKey = (plan: string): string => `mainspring.work.person.${plan}`;

export function readWorkSegment(storage: PrefStorage | null, plan: string): WorkSegment {
	const v = readPref(storage, workSegmentKey(plan));
	return WORK_SEGMENTS.find((s) => s === v) ?? DEFAULT_WORK_SEGMENT;
}
export function writeWorkSegment(
	storage: PrefStorage | null,
	plan: string,
	segment: WorkSegment,
): void {
	writePref(storage, workSegmentKey(plan), segment);
}
/** The person's resource id; the plan may no longer have them. */
export const readWorkPerson = (storage: PrefStorage | null, plan: string): string | null =>
	readPref(storage, workPersonKey(plan)) || null;
export function writeWorkPerson(storage: PrefStorage | null, plan: string, person: string): void {
	writePref(storage, workPersonKey(plan), person);
}
