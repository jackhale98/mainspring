// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { indexOf } from '../workload/testing';
import { placeholdersOf } from './placeholders';

const plan = (flags: string, tbd: string): string => `project p "P" 2026-01-05 +1y {
}
${flags}
resource open "To hire" { ${tbd}
	resource dev "Developer"
}
resource ana "Ana"
`;

describe('placeholdersOf', () => {
	it('has the people with the flag, and the members of a group with it', () => {
		const index = indexOf(plan('flags placeholder', 'flags placeholder'));
		expect([...placeholdersOf(index)]).toEqual(['open', 'dev']);
		expect(placeholdersOf(index)).toBe(placeholdersOf(index));
	});

	it('is empty in a plan without the flag', () => {
		expect(placeholdersOf(null).size).toBe(0);
		expect(placeholdersOf(indexOf(plan('', ''))).size).toBe(0);
		expect(placeholdersOf(indexOf(plan('flags placeholder', ''))).size).toBe(0);
	});
});
