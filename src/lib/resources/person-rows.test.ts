// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { PersonDetails } from './person';
import { PERSON_MAIN, PERSON_OTHER, personRows, type PersonRowInput } from './person-rows';

const unset = { kind: 'unset' } as const;
const own = (text: string) => ({ kind: 'own', text }) as unknown as PersonDetails['rate'];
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
const rows = (over: Partial<PersonRowInput> = {}) => {
	const r = personRows({ d: person(), week: null, leaves: 0, nameOf: (id) => `<${id}>`, ...over });
	return Object.fromEntries([...r.main, ...r.other].map((x) => [x.key, [x.value, x.unset]]));
};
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
	it('has a row or an offer for every setting, each with a label', () => {
		const x = { d: person(), week: null, leaves: 0, nameOf: String };
		const r = personRows({ ...x, login: null });
		expect(personRows(x).other.map((o) => o.key)).not.toContain('login');
		expect(r.main.map((x) => x.key)).toEqual([...PERSON_MAIN]);
		expect(r.other.map((x) => x.key)).toEqual([...PERSON_OTHER]);
		for (const x of [...r.main, ...r.other]) expect(x.label).toMatch(/^[A-Z]/);
	});

	it('says what a person without settings has, as defaults', () => {
		expect(rows()).toMatchObject({
			group: ['None (top level)', true],
			efficiency: ['1', true],
			leaves: ['None', true],
			booked: ['Nothing', true],
			rate: ['Not set', true],
			managers: ['Nobody', true],
		});
	});

	it('says what the plan writes', () => {
		const d = person({
			group: { id: 'dev', name: 'Developers' },
			efficiency: own('0.8'),
			rate: own('450'),
			managers: { own: ['jo'], inherited: ['max'], textOnly: null },
			booked: [{ id: 't', name: 'T', minutes: 480 }],
			bookedMinutes: 480,
		});
		expect(rows({ d, leaves: 2 })).toMatchObject({
			group: ['Developers', false],
			efficiency: ['0.8', false],
			leaves: ['2 leaves', false],
			rate: ['450', false],
			managers: ['<max>, <jo>', false],
		});
		expect(rows({ d })['booked']?.[0]).toMatch(/ in 1 task$/);
	});

	it('says the working days, or where they come from', () => {
		expect(rows({ week: week(true, ['mon', 'sat']) })['hours']).toEqual(['Mon, Sat', false]);
		expect(rows({ week: week(true, []) })['hours']).toEqual(['No working days', false]);
		expect(rows({ week: week(false, ['mon']) })['hours']).toEqual(['As the project', true]);
		const d = person({ group: { id: 'dev', name: 'Developers' } });
		expect(rows({ d, week: week(false, ['mon']) })['hours']).toEqual(['As Developers', true]);
	});
});
