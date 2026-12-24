// SPDX-License-Identifier: GPL-2.0-or-later
// The cost intents (ADR-0030): the exact text each writes, and what each refuses.
import { describe, expect, it } from 'vitest';
import { applyIntent } from './apply';
import './costs';
import { costsState, giveAccounts, leftOut, personRate, taskCosts } from './costs-read';
import { setup, textsAfter } from './testing';
import type { EditIntent } from './types';

const run = (plan: string, intent: EditIntent) => {
	const s = setup(plan);
	return applyIntent(s.snap, s.index, intent);
};
const after = (plan: string, intent: EditIntent): string => {
	const s = setup(plan);
	return textsAfter(s.snap, applyIntent(s.snap, s.index, intent))['plan.tjp'] ?? '';
};
const read = (plan: string) => {
	const { snap, index } = setup(plan);
	return { state: costsState(snap, index), task: (id: string) => taskCosts(snap, index, id) };
};

const HEAD = 'project p "P" 2026-01-05 +6m {\n  timezone "UTC"\n}\n';
const PLAN = `${HEAD}
resource ann "Ann"

# The first phase
task build "Build" {
  # Hire it early
  task crane "Crane" {
    length 5d
  }
  task handover "Handover" {
    milestone
    depends !crane
  }
}
task paint "Paint" { length 2d }
task done "Done"
`;
const BLOCK = `rate 400
account cost "Cost" {
  account labor "Labor"
  account other "Other"
}
account revenue "Revenue"
balance cost revenue
`;
const on: EditIntent = { type: 'setUpCosts', rate: '400', currency: 'USD' };
const ON = after(PLAN, on);

const fixed = (
	task: string,
	amount: string | null,
	when: 'onstart' | 'onend' | 'perday' = 'onstart',
) => ({ type: 'setFixedCost', task, cost: amount === null ? null : { amount, when } }) as const;
const pay = (task: string, amount: string | null) =>
	({ type: 'setPayment', task, amount }) as const;
const account = (task: string, id: string | null) =>
	({ type: 'setTaskAccount', task, account: id }) as const;

describe('setUpCosts', () => {
	it('writes the text of phase-5.md release 11', () => {
		expect(ON).toBe(
			PLAN.replace('  timezone "UTC"\n', '  timezone "UTC"\n  currency "USD"\n')
				.replace('}\n\nresource', `}\n\n${BLOCK}\nresource`)
				.replace('"Build" {\n', '"Build" {\n  chargeset labor\n')
				.replace('{ length 2d }', '{ chargeset labor length 2d }')
				.replace('task done "Done"', 'task done "Done" {\n  chargeset labor\n}'),
		);
		expect(run(ON, on)).toEqual({ status: 'noop', reason: 'already-set' });
		expect(read(ON).state).toMatchObject({
			on: true,
			cost: 'cost',
			revenue: 'revenue',
			lock: null,
			currency: { name: 'USD', written: true },
			rate: { amount: '400', late: false, lock: null },
		});
	});
	it('numbers ids that are taken and keeps a rate that is there', () => {
		const plan = `${HEAD}rate 100\naccount labor "L" { account other "O" }\ntask a "A"\n`;
		const text = after(plan, { ...on, accounts: 'new' });
		expect(text).toContain('rate 400\naccount labor "L"');
		expect(text).toContain(
			'\n\naccount cost "Cost" {\n  account labor_2 "Labor"\n  account other_2',
		);
		expect(text).toContain('balance cost revenue\n\nrate 400');
		expect(text).toContain('task a "A" {\n  chargeset labor_2\n}');
	});
	it('leaves rate and currency as they are when not given', () => {
		const text = after(PLAN, { type: 'setUpCosts', rate: null, currency: '' });
		expect(text).toContain(`}\n\n${BLOCK.replace('rate 400\n', '')}\nresource`);
		expect(text).not.toContain('currency');
	});
	it('asks which accounts count when the names do not say it', () => {
		const plan = `${HEAD}account a "A"\naccount b "B"\ntask t "T"\n`;
		expect(read(plan).state).toMatchObject({ on: false, found: null, choose: true });
		expect(run(plan, on)).toMatchObject({ reason: 'costs-which' });
		const text = after(plan, { ...on, accounts: { cost: 'b', revenue: 'a' } });
		expect(text).toContain('account b "B"\nbalance b a\ntask t "T" {\n  chargeset b\n}');
		for (const pair of [
			{ cost: 'a', revenue: 'a' },
			{ cost: 'a', revenue: 'x' },
		])
			expect(run(plan, { ...on, accounts: pair })).toMatchObject({ status: 'refused' });
	});
	it('leaves a task alone that says something about accounts, and lists it', () => {
		const plan = `${HEAD}macro m [ chargeset x ]\ntask a "A" {\n  task b "B" { chargeset x }\n}\ntask c "C" {\n  \${m}\n}\ntask d "D"\naccount x "X"\n`;
		const { snap, index } = setup(plan);
		expect(leftOut(snap, index)).toEqual(['a', 'c']);
		const text = after(plan, on);
		expect(text.match(/chargeset labor/g)).toHaveLength(1);
		expect(leftOut(...(Object.values(pick(text)) as [never, never]))).toEqual(['a', 'c']);
	});
	it('does not stand in front of a macro call, which would join the statement', () => {
		const plan = `${HEAD}macro who [ allocate ann ]\nresource ann "Ann"\ntask a "A" {\n  \${who}\n  effort 2d\n}\n`;
		expect(after(plan, on)).toContain('{\n  ${who}\n  chargeset labor\n  effort 2d\n}');
	});
	it('goes in a plan that is only a header, with its line breaks', () => {
		expect(after('project p "P" 2026-01-05 +1m', { ...on, currency: '' })).toBe(
			`project p "P" 2026-01-05 +1m\n\n${BLOCK}`.trimEnd(),
		);
		const crlf = PLAN.replace(/\n/g, '\r\n');
		expect(after(crlf, on)).toBe(ON.replace(/\n/g, '\r\n'));
	});
});

const pick = (text: string) => {
	const { snap, index } = setup(text);
	return { snap, index };
};

describe('turnOffCosts', () => {
	it('takes the balance line, and turning on puts it back', () => {
		const off = after(ON, { type: 'turnOffCosts' });
		expect(off).toBe(ON.replace('balance cost revenue\n', ''));
		expect(read(off).state).toMatchObject({
			on: false,
			choose: false,
			found: { cost: 'cost', revenue: 'revenue' },
		});
		expect(after(off, { type: 'setUpCosts', rate: null, currency: '' })).toBe(ON);
		expect(run(PLAN, { type: 'turnOffCosts' })).toMatchObject({ status: 'noop' });
	});
	it('refuses several balance lines, and rewrites one that says none', () => {
		const two = `${ON}balance revenue cost\n`;
		expect(run(two, { type: 'turnOffCosts' })).toMatchObject({ reason: 'cost-form' });
		const none = ON.replace('balance cost revenue', 'balance -');
		expect(read(none).state.on).toBe(false);
		expect(after(none, { type: 'setUpCosts', rate: null, currency: '' })).toBe(ON);
	});
});

describe('setDefaultRate', () => {
	const rate = (r: string | null): EditIntent => ({ type: 'setDefaultRate', rate: r });
	it('writes, changes and removes the rate', () => {
		const text = after(PLAN, rate('90.25'));
		expect(text).toBe(PLAN.replace('}\n\nresource', '}\n\nrate 90.25\n\nresource'));
		expect(after(text, rate(null))).toBe(PLAN);
		expect(after(ON, rate('500'))).toBe(ON.replace('rate 400', 'rate 500'));
		expect(after(ON, rate(null))).toBe(ON.replace('rate 400\n', ''));
		expect(run(ON, rate('400.0'))).toMatchObject({ status: 'noop' });
		for (const bad of ['-1', '1,000', '.5', '1e3', '']) {
			expect(run(ON, rate(bad))).toMatchObject({ reason: 'invalid-value' });
		}
		expect(run(`${ON}rate 5\n`, rate('6'))).toMatchObject({ reason: 'cost-form' });
	});
	it('says where a person gets the rate from', () => {
		const { snap, index } = pick(
			`${HEAD}resource early "E"\nrate 400\nresource g "G" {\n  rate 10\n  resource a "A"\n  resource b "B" { rate 20 }\n}\nresource c "C"\n`,
		);
		const of = (id: string) => personRate(snap, index, id);
		expect(of('early')).toEqual({ own: null, inherited: null, lock: null });
		expect(of('a')).toMatchObject({ own: null, inherited: { amount: '10', from: 'g' } });
		expect(of('b')).toMatchObject({ own: '20', inherited: { amount: '10', from: 'g' } });
		expect(of('c')).toMatchObject({ own: null, inherited: { amount: '400', from: null } });
		expect(costsState(snap, index).rate.late).toBe(true);
	});
});

describe('setFixedCost', () => {
	it('writes, changes and removes a charge', () => {
		const text = after(ON, fixed('build.crane', '1200'));
		expect(text).toBe(ON.replace('length 5d\n', 'length 5d\n    charge 1200 onstart\n'));
		expect(after(text, fixed('build.crane', null))).toBe(ON);
		expect(after(text, fixed('build.crane', '9.5', 'perday'))).toContain('charge 9.5 perday\n');
		expect(run(text, fixed('build.crane', '1200.00'))).toMatchObject({ status: 'noop' });
		expect(read(text).task('build.crane')).toMatchObject({
			account: { ids: ['labor'], from: 'build' },
			charge: { amount: '1200', when: 'onstart' },
			chargeIs: 'cost',
			lock: null,
		});
		expect(read(text).task('build')?.follow).toEqual(['build.crane']);
	});
	it('stands above the first subtask, and in a one-line body', () => {
		expect(after(ON, fixed('build', '5', 'onend'))).toContain(
			'chargeset labor\n  charge 5 onend\n  # Hire it early\n',
		);
		expect(after(ON, fixed('paint', '5'))).toContain(
			'{ chargeset labor charge 5 onstart length 2d }',
		);
	});
	it('gives a task without an account the first cost account', () => {
		const text = ON.replace('  chargeset labor\n  # Hire', '  # Hire');
		expect(after(text, fixed('build.crane', '5'))).toContain(
			'length 5d\n    chargeset labor\n    charge 5 onstart\n',
		);
		expect(run(PLAN, fixed('build.crane', '5'))).toMatchObject({ reason: 'costs-off' });
	});
	it('refuses what it cannot write', () => {
		const as = (charge: string) => ON.replace('length 5d', `length 5d\n    ${charge}`);
		for (const charge of [
			'charge 5 perhour',
			'charge 5 perweek',
			'charge 5 onstart charge 6 onend',
		])
			expect(run(as(charge), fixed('build.crane', '7'))).toMatchObject({ reason: 'cost-form' });
		expect(run(as('${x}'), fixed('build.crane', '7'))).toMatchObject({ reason: 'text-only' });
		expect(run(ON, fixed('build.handover', '7', 'perday'))).toMatchObject({
			reason: 'milestone-per-day',
		});
		expect(run(ON, fixed('build.crane', '-7'))).toMatchObject({ reason: 'invalid-value' });
		const paid = after(ON, pay('build.handover', '1'));
		expect(run(paid, fixed('build.handover', '7'))).toMatchObject({ reason: 'cost-other' });
		expect(run(paid, fixed('build.handover', null))).toMatchObject({ status: 'noop' });
	});
	it('locks what a scenario or a macro says', () => {
		const sc = ON.replace(
			'timezone "UTC"',
			'timezone "UTC"\n  scenario plan "P" { scenario slow "S" }',
		).replace('length 5d', 'length 5d\n    slow:charge 5 onstart');
		expect(read(sc).task('build.crane')).toMatchObject({ lock: 'scenario', accountLock: null });
		expect(run(sc, fixed('build.crane', '7'))).toMatchObject({ reason: 'cost-form' });
	});
});

describe('setPayment', () => {
	const PAID = after(ON, pay('build.handover', '9000'));
	it('writes the text of phase-5.md, and takes all of it away', () => {
		expect(PAID).toBe(
			ON.replace(
				'depends !crane\n',
				'depends !crane\n    purge chargeset\n    chargeset revenue\n    charge 9000 onstart\n',
			),
		);
		expect(after(PAID, pay('build.handover', null))).toBe(ON);
		expect(after(PAID, pay('build.handover', '10'))).toBe(PAID.replace('9000', '10'));
		expect(read(PAID).task('build.handover')).toMatchObject({
			milestone: true,
			account: { ids: ['revenue'], from: null },
			inherited: { ids: ['labor'], from: 'build' },
			charge: { amount: '9000', when: 'onstart' },
			chargeIs: 'payment',
		});
	});
	it('changes the account of a top-level milestone and back', () => {
		const paid = after(ON, pay('done', '9'));
		expect(paid).toContain('task done "Done" {\n  chargeset revenue\n  charge 9 onstart\n}');
		expect(after(paid, pay('done', null))).toBe(ON);
	});
	it('uses the revenue account of the group', () => {
		const sold = ON.replace('chargeset labor\n  # Hire', 'chargeset revenue\n  # Hire');
		const text = after(sold, pay('build.handover', '9'));
		expect(text).toBe(sold.replace('depends !crane\n', 'depends !crane\n    charge 9 onstart\n'));
		expect(after(text, pay('build.handover', null))).toBe(sold);
		expect(after(sold, fixed('build.handover', '9'))).toContain(
			'    purge chargeset\n    chargeset labor\n    charge 9 onstart\n',
		);
	});
	it('is for milestones, and not beside a fixed cost', () => {
		for (const id of ['build', 'build.crane', 'paint'])
			expect(run(ON, pay(id, '9'))).toMatchObject({ reason: 'not-a-milestone' });
		const cost = after(ON, fixed('done', '5'));
		expect(run(cost, pay('done', '9'))).toMatchObject({ reason: 'cost-other' });
		expect(run(PLAN, pay('done', '9'))).toMatchObject({ reason: 'costs-off' });
	});
});

describe('setTaskAccount', () => {
	it('sets, changes and gives back the inherited account', () => {
		const text = after(ON, account('build.crane', 'other'));
		expect(text).toBe(
			ON.replace('    length 5d\n', '    purge chargeset\n    chargeset other\n    length 5d\n'),
		);
		expect(after(text, account('build.crane', null))).toBe(ON);
		expect(after(text, account('build.crane', 'labor'))).toBe(ON);
		expect(run(ON, account('build.crane', 'labor'))).toMatchObject({ status: 'noop' });
		expect(after(ON, account('build', 'other'))).toBe(
			ON.replace('chargeset labor\n  # Hire', 'chargeset other\n  # Hire'),
		);
	});
	it('keeps an amount from losing its account', () => {
		const text = after(ON, fixed('build.crane', '5'));
		expect(run(text, account('build', null))).toMatchObject({ reason: 'charge-no-account' });
		expect(after(ON, account('build', null))).toContain('"Build" {\n  # Hire');
	});
	it('keeps the account of a task inside when its group gets one', () => {
		const text = after(after(ON, account('build', null)), account('build.crane', 'other'));
		expect(text).toContain('{\n    chargeset other\n    length 5d');
		expect(after(text, account('build', 'labor'))).toBe(after(ON, account('build.crane', 'other')));
	});
	it('refuses accounts no task can be charged to', () => {
		for (const id of ['cost', 'balance'])
			expect(run(ON, account('build', id))).toMatchObject({ status: 'refused' });
		const split = ON.replace(
			'chargeset labor\n  # Hire',
			'chargeset labor 40%, other 60%\n  # Hire',
		);
		expect(run(split, account('build', 'labor'))).toMatchObject({ reason: 'cost-form' });
		expect(read(split).task('build')).toMatchObject({ accountLock: 'split' });
		expect(after(split, account('build.crane', 'other'))).toContain('purge chargeset');
	});
	it('gives the tasks without an account one, in one edit', () => {
		const plan = `${HEAD}\n${BLOCK}\ntask a "A" {\n  task b "B" { length 1d }\n  task c "C" { length 1d }\n}\ntask d "D" {\n  task e "E" { length 1d chargeset other }\n  task f "F" { length 1d }\n}\n`;
		const { snap, index } = pick(plan);
		const batch = giveAccounts(snap, index, ['a.b', 'a.c', 'd.f']);
		if (!batch) throw new Error('no batch');
		expect(after(plan, batch)).toBe(
			plan
				.replace('"A" {\n', '"A" {\n  chargeset labor\n')
				.replace('"F" { length', '"F" { chargeset labor length'),
		);
		expect(giveAccounts(snap, index, ['d.e'])).toBeNull();
	});
});

describe('addAccount', () => {
	const add = (parent: string, name: string, id?: string): EditIntent => ({
		type: 'addAccount',
		parent,
		name,
		...(id === undefined ? {} : { id }),
	});
	it('adds one after the last in its parent', () => {
		expect(after(ON, add('cost', 'Travel & "food"'))).toContain(
			'  account other "Other"\n  account travel_food "Travel & \\"food\\""\n}',
		);
		expect(after(ON, add('cost', 'Labor'))).toContain('account labor_2 "Labor"\n}');
		expect(after(ON, add('revenue', 'Grants'))).toContain(
			'account revenue "Revenue" {\n  account grants "Grants"\n}\nbalance',
		);
		expect(after(ON, add('cost', '旅費'))).toContain('account account "旅費"');
	});
	it('refuses where TaskJuggler would', () => {
		expect(run(ON, add('labor', 'X'))).toMatchObject({ reason: 'account-in-use' });
		expect(run(ON, add('cost', 'X', 'other'))).toMatchObject({ reason: 'id-collision' });
		expect(run(ON, add('cost', 'X', '1x'))).toMatchObject({ reason: 'invalid-value' });
		expect(run(ON, add('none', 'X'))).toMatchObject({ reason: 'unknown-target' });
		expect(run(ON, add('cost', '${x}'))).toMatchObject({ reason: 'unsafe-text' });
	});
});

describe('a plan of several files', () => {
	const files = (include: string, task: string) => ({
		'plan.tjp': `${ON.replace(/task build[^]*/, '')}${include}\n`,
		'part.tji': task,
	});
	const go = (all: Record<string, string>, intent: EditIntent) => {
		const s = setup(all);
		const r = applyIntent(s.snap, s.index, intent);
		return r.status === 'edit'
			? textsAfter(s.snap, r)['part.tji']
			: [r.status, 'reason' in r && r.reason];
	};
	const part = 'task a "A" {\n  chargeset labor\n  length 1d\n}\n';
	it('writes where the task is', () => {
		expect(go(files('include "part.tji"', part), fixed('a', '5'))).toBe(
			part.replace('labor\n', 'labor\n  charge 5 onstart\n'),
		);
	});
	it('says of a file read twice that only the text can change it', () => {
		const twice = 'task u "U" {\n  include "part.tji"\n}\ntask v "V" {\n  include "part.tji"\n}';
		expect(go(files(twice, part), fixed('u.a', '5'))).toEqual(['refused', expect.anything()]);
	});
	it('changes an amount in a supplement there', () => {
		const more = 'supplement task a {\n  charge 5 onend\n}\n';
		const all = files('include "part.tji"', part + more);
		expect(go(all, fixed('a', '6', 'onend'))).toBe(part + more.replace('5', '6'));
		// The block is the person's own and stays.
		expect(go(all, fixed('a', null))).toBe(part + more.replace(/  charge.*\n/, ''));
	});
});
