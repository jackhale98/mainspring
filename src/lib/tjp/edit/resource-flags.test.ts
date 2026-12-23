// SPDX-License-Identifier: GPL-2.0-or-later
// setResourceFlag in plans of several files (depth-people-testing.ts has the cases of one).
import { describe, expect, it } from 'vitest';
import { flagOfResource } from '../index/flag-of';
import { applyIntent } from './apply';
import { HEADER } from './depth-testing';
import './resource-flags';
import { setup, textsAfter } from './testing';
import type { EditResult } from './types';

type Files = Record<string, string>;
const run = (files: Files, resource: string, on = true): EditResult => {
	const s = setup(files);
	return applyIntent(s.snap, s.index, { type: 'setResourceFlag', resource, flag: 'ph', on });
};
const after = (files: Files, resource: string, on = true): Files =>
	textsAfter(setup(files).snap, run(files, resource, on));

const PLAN = `${HEADER}include "flags.tji"\ninclude "people.tji"\n`;

describe('setResourceFlag', () => {
	it('declares the flag in the last list above the people, in its own file', () => {
		const files = {
			'plan.tjp': PLAN,
			'flags.tji': 'flags a, b\n',
			'people.tji': 'resource ana "Ana"\nresource bo "Bo"\n',
		};
		const now = after(files, 'bo');
		expect(now).toEqual({
			...files,
			'flags.tji': 'flags a, b, ph\n',
			'people.tji': 'resource ana "Ana"\nresource bo "Bo" {\n  flags ph\n}\n',
		});
		expect(flagOfResource(setup(now).index, 'bo', 'ph')).toBe('own');
		expect(after(now, 'bo', false)['people.tji']).toBe(
			'resource ana "Ana"\nresource bo "Bo" {\n}\n',
		);
	});

	it('declares it above the first person when no list is above them', () => {
		const now = after(
			{ 'plan.tjp': PLAN, 'flags.tji': '\n', 'people.tji': '# Us\nresource ana "Ana" { }\n' },
			'ana',
		);
		expect(now['people.tji']).toMatch(/^flags ph\n(?:\n)?# Us\nresource ana "Ana" \{/);
		expect(flagOfResource(setup(now).index, 'ana', 'ph')).toBe('own');
	});

	it('points at the statement of the group that gives it', () => {
		const files = {
			'plan.tjp': `${HEADER}flags ph\nresource team "Team" {\n  flags ph\n}\ninclude "people.tji" { resourceprefix team }\n`,
			'people.tji': 'resource ana "Ana"\n',
		};
		const s = setup(files);
		const r = run(files, 'ana', false);
		if (r.status !== 'refused') throw new Error(r.status);
		expect(r.reason).toBe('inherited');
		expect(r.at.map((p) => s.file(p.file).text.sliceString(p.from, p.to))).toEqual(['flags ph']);
		expect(run(files, 'ana')).toEqual({ status: 'noop', reason: 'already-set' });
	});
});
