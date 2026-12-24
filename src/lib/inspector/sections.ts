// SPDX-License-Identifier: GPL-2.0-or-later
/** The named sections of the details and of Settings in the side panel, and how the open ones are stored. */
import type { RowFact } from './rows';
import type { PrefStorage } from '../resources/prefs';

export const SECTIONS = [
	// A task's.
	'why',
	'successors',
	'cost',
	'scheduling',
	'more',
	'limits',
	'shifts',
	'placeholder',
	'fields',
	'text',
	// A person's.
	'hours',
	'leaves',
	'booked',
	'contact',
	'managers',
	// Settings (ADR-0025 #5).
	'set-dates',
	'set-now',
	'set-baseline',
	'set-scenarios',
	'set-costs',
	'set-hours',
	'set-timezone',
	'set-format',
	'set-checks',
	'set-theme',
	'set-editor',
	'set-move',
	'set-github',
	'set-keys',
	'set-folder',
	'set-offline',
	'set-storage',
	'set-install',
	'set-updates',
	'set-engine',
] as const;
export type Section = (typeof SECTIONS)[number];

/** Open until someone closes them: why the task is where it is, and what a person is booked on. */
const DEFAULT: readonly Section[] = ['why', 'booked'];
export const SECTIONS_KEY = 'mainspring.details.sections';

export const isSection = (name: unknown): name is Section =>
	(SECTIONS as readonly unknown[]).includes(name);

/** The stored open sections; the default for nothing stored, or for what is not a list. */
export function readSections(storage: PrefStorage | null): readonly Section[] {
	try {
		const list: unknown = JSON.parse(storage?.getItem(SECTIONS_KEY) ?? 'null');
		return Array.isArray(list) ? list.filter(isSection) : DEFAULT;
	} catch {
		return DEFAULT;
	}
}

/** What a closed section says about itself: the settings in it that the plan sets, by name; an issue by its number. */
export const setIn = <K extends string>(facts: readonly RowFact<K>[], keys: readonly K[]): string =>
	facts
		.filter((f) => keys.includes(f.key) && !f.unset)
		.map((f) => (f.key === 'issue' ? f.value : f.label))
		.join(', ');
