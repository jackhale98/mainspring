// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { PersonDetails } from './person';
import { PERSON_ROWS, personRows, type PersonRowInput } from './person-rows';

const unset = { kind: 'unset' } as const;
const own = (text: string) => ({ kind: 'own', text }) as unknown as PersonDetails['email'];
const person = (over: Partial<PersonDetails> = {}): PersonDetails =>
	({
		id: 'ana',
		name: 'Ana',
		group: null,
		efficiency: unset,
		rate: unset,
		email: unset,
		managers: { own: [], inherited: [], textOnly: null },
		booked: [],
		bookedMinutes: 0,
		...over,
	}) as unknown as PersonDetails;
const input = (over: Partial<PersonRowInput> = {}): PersonRowInput => ({
	d: person(),
	week: null,
	leaves: 0,
	nameOf: (id) => `<${id}>`,
	...over,
});
const rows = (over: Partial<PersonRowInput> = {}) =>
	Object.fromEntries(personRows(input(over)).map((x) => [x.key, [x.value, x.unset]]));
const week = (isOwn: boolean, on: string[]) =>
	({
		kind: 'week',
		own: isOwn,
		days: ['mon', 'tue', 'sat'].map((day) => ({
			day,
			ranges: on.includes(day) ? [[540, 1020]] : [],
		})),
	}) as unknown as PersonRowInput['week'];

describe('personRows', () => {
	it('has every folded row, each with a label; the hours once there is a week to read', () => {
		const all = personRows(input({ week: week(false, []) }));
		expect(all.map((r) => r.key)).toEqual([...PERSON_ROWS]);
		for (const r of all) expect(r.label).toMatch(/^[A-Z]/);
		expect(personRows(input()).map((r) => r.key)).not.toContain('hours');
	});

	it('says what a person without settings has, as defaults', () => {
		expect(rows()).toMatchObject({
			leaves: ['None', true],
			contact: ['None', true],
			managers: ['Nobody', true],
			text: ['ana', false],
		});
	});

	it('says what the plan writes', () => {
		const d = person({
			email: own('ana@example.com'),
			managers: { own: ['jo'], inherited: ['max'], textOnly: null },
		});
		expect(rows({ d, leaves: 2, login: 'ana-1' })).toMatchObject({
			leaves: ['2 leaves', false],
			contact: ['E-mail, GitHub', false],
			managers: ['<max>, <jo>', false],
		});
		// The rate is not one of them: it stands with the costs (ADR-0030).
		expect(rows({ d: person({ email: own('a@b.org') }), login: null })['contact']).toEqual([
			'E-mail',
			false,
		]);
	});

	it('says the working days, or where they come from', () => {
		expect(rows({ week: week(true, ['mon', 'sat']) })['hours']).toEqual(['Mon, Sat', false]);
		expect(rows({ week: week(true, []) })['hours']).toEqual(['No working days', false]);
		expect(rows({ week: week(false, ['mon']) })['hours']).toEqual(['As the project', true]);
		const d = person({ group: { id: 'dev', name: 'Developers' } });
		expect(rows({ d, week: week(false, ['mon']) })['hours']).toEqual(['As Developers', true]);
	});
});
