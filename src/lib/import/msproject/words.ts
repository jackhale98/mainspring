// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The words the import writes into a plan itself, where the file has none. Everything the import says
 * about a plan is in the view's strings (T32); these stand in the user's own text.
 */
export const WORDS = {
	plan: 'Imported plan',
	task: (id: number | null) => (id === null ? 'Task' : `Task ${id}`),
	person: (id: number | null) => (id === null ? 'Person' : `Person ${id}`),
	/** The milestone a task waits for that has a date and a link (starts.ts). */
	earliest: (task: string) => `${task}: earliest start`,
	/** The milestone at the start of a task (starts.ts). */
	begins: (task: string) => `${task}: start`,
	/** The milestone at the start of the plan (starts.ts). */
	start: 'Start',
	/** As Project names them. */
	baseline: (n: number) => (n === 0 ? 'Baseline' : `Baseline ${n}`),
} as const;
