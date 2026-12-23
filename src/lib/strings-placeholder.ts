// SPDX-License-Identifier: GPL-2.0-or-later
/** Copy of a person's "Placeholder" setting and of "Replace with" (components/depth). */
const tasks = (n: number): string => (n === 1 ? '1 task' : `${n} tasks`);

export const placeholderStrings = {
	title: 'Placeholder',
	yes: 'Yes',
	mark: 'Not staffed yet',
	from: (group: string) => `Set for the group ${group}.`,
	replace: 'Replace with',
	choose: 'Choose a person',
	marked: (name: string) => `${name} is a placeholder`,
	unmarked: (name: string) => `${name} is no longer a placeholder`,
	replaced: (from: string, to: string, n: number) => `${to} replaces ${from} on ${tasks(n)}`,
};
