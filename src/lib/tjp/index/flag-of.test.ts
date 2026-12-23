// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { HEADER, SCENARIOS } from '../edit/depth-testing';
import { setup } from '../edit/testing';
import { flagOfResource } from './flag-of';

const FLAGS = 'flags ph, old\n';
const of = (files: string | Record<string, string>, id = 'ana', flag = 'ph'): string | null =>
	flagOfResource(setup(files).index, id, flag);
const team = (above: string, own = '', below = ''): string =>
	`${HEADER}${FLAGS}resource team "Team" {\n${above}\nresource ana "Ana" { ${own} }\n${below}\n}\n`;

describe('flagOfResource', () => {
	it('is the flag a person names', () => {
		expect(of(team('', 'flags old, ph'))).toBe('own');
		expect(of(team('', 'flags old'))).toBeNull();
		expect(of(team('', 'flags old flags ph'))).toBe('own');
		expect(of(team('', 'flags old, # soon\n ph'))).toBe('own');
		expect(of(team(''), 'zoe')).toBeNull();
	});

	it('is the flag a group gives, when it is read above the person', () => {
		expect(of(team('flags ph'))).toBe('inherited');
		expect(of(team('flags ph', 'flags ph'))).toBe('inherited');
		expect(of(team('', '', 'flags ph'))).toBeNull();
		expect(of(team('', '', 'flags ph'), 'team')).toBe('own');
		expect(of(`${team('')}supplement resource team { flags ph }\n`)).toBeNull();
	});

	it('is that of the top scenario', () => {
		const plan = (list: string): string => `${SCENARIOS}${FLAGS}resource ana "Ana" { ${list} }\n`;
		expect(of(plan('act:flags ph'))).toBeNull();
		expect(of(plan('plan:flags ph'))).toBe('own');
	});

	it('follows the order of the includes', () => {
		const files = (first: string, last: string): Record<string, string> => ({
			'plan.tjp': `${HEADER}${FLAGS}resource team "Team"\n${first}include "ana.tji" { resourceprefix team }\n${last}`,
			'ana.tji': 'resource ana "Ana"\n',
		});
		const more = 'supplement resource team { flags ph }\n';
		expect(of(files(more, ''))).toBe('inherited');
		expect(of(files('', more))).toBeNull();
	});
});
