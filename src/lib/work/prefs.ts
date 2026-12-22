// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Work view remembers per plan in this browser (phase-5.md 5.1; ADR-0008 #3): the part shown
 * (My work, the board or the issues), whose work it is, whether the issues are a list or a board, and the
 * group and the unit of the last issue made into a task. Never plan text; blocked or full storage and
 * unknown values mean "no preference" (state/storage.ts).
 */
import { readPref, writePref, type PrefStorage } from '../state/storage';
import type { IssueLayout, WorkSegment } from './types';

export const WORK_SEGMENTS: readonly WorkSegment[] = ['mine', 'board', 'issues'];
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

export const issueLayoutKey = (plan: string): string => `mainspring.work.issues.${plan}`;
export const readIssueLayout = (storage: PrefStorage | null, plan: string): IssueLayout =>
	readPref(storage, issueLayoutKey(plan)) === 'board' ? 'board' : 'list';
export function writeIssueLayout(
	storage: PrefStorage | null,
	plan: string,
	layout: IssueLayout,
): void {
	writePref(storage, issueLayoutKey(plan), layout);
}

/** Where the last issue went in the plan (a task's id, or '' for the top level) and the unit of its size. */
export const addPlaceKey = (plan: string): string => `mainspring.work.add.${plan}`;
export function readAddPlace(
	storage: PrefStorage | null,
	plan: string,
): { readonly place: string; readonly unit: string } {
	const [unit = '', place = ''] = (readPref(storage, addPlaceKey(plan)) ?? '').split(' ');
	return { place, unit };
}
export function writeAddPlace(
	storage: PrefStorage | null,
	plan: string,
	last: { readonly place: string; readonly unit: string },
): void {
	writePref(storage, addPlaceKey(plan), `${last.unit} ${last.place}`);
}
