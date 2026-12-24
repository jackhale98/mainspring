// SPDX-License-Identifier: GPL-2.0-or-later
import { beforeEach, describe, expect, it } from 'vitest';
import { costsView } from './costs-view.svelte';

const baselines = [{ id: 'b1' }, { id: 'b2' }];

beforeEach(() => {
	costsView.budget = null;
	costsView.closed = new Set();
});

describe('budgetOn', () => {
	it('follows Compare with while nothing is chosen here', () => {
		expect(costsView.budgetOn(baselines, { kind: 'baseline', id: 'b2' })).toEqual({ id: 'b2' });
		expect(costsView.budgetOn(baselines, { kind: 'scenario', id: 'b2' })).toBeNull();
		expect(costsView.budgetOn(baselines, null)).toBeNull();
		// A baseline set without costs is not in the list.
		expect(costsView.budgetOn([{ id: 'b1' }], { kind: 'baseline', id: 'b2' })).toBeNull();
	});

	it('takes what is chosen here, none included', () => {
		costsView.budget = 'b1';
		expect(costsView.budgetOn(baselines, { kind: 'baseline', id: 'b2' })).toEqual({ id: 'b1' });
		costsView.budget = 'none';
		expect(costsView.budgetOn(baselines, { kind: 'baseline', id: 'b2' })).toBeNull();
		costsView.budget = 'gone';
		expect(costsView.budgetOn(baselines, { kind: 'baseline', id: 'b2' })).toEqual({ id: 'b2' });
	});
});

describe('toggle', () => {
	it('closes and opens an account', () => {
		costsView.toggle('cost');
		expect(costsView.closed.has('cost')).toBe(true);
		costsView.toggle('cost');
		expect(costsView.closed.has('cost')).toBe(false);
	});
});

describe('forPlan', () => {
	it('keeps what was chosen for the plan it is of, and drops it for another', () => {
		costsView.forPlan('one');
		costsView.budget = 'none';
		costsView.toggle('cost');
		costsView.forPlan('one');
		expect(costsView.budget).toBe('none');
		costsView.forPlan('two');
		expect(costsView.budget).toBeNull();
		expect(costsView.closed.size).toBe(0);
	});
});
