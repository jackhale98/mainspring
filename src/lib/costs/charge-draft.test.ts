// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { ChargeDraft } from './charge-draft.svelte';

const yes = (): Promise<boolean> => Promise.resolve(true);
const no = (): Promise<boolean> => Promise.resolve(false);

describe('ChargeDraft', () => {
	it('says what the plan says', () => {
		const d = new ChargeDraft();
		expect(d.amount(null)).toBeNull();
		expect(d.when(null, 'onend')).toBe('onend');
		const plan = { amount: '1200', when: 'perday' } as const;
		expect(d.amount(plan)).toBe('1200');
		expect(d.when(plan, 'onend')).toBe('perday');
		expect(d.when({ amount: '5', when: 'perhour' }, 'onend')).toBe('onend');
	});

	it('keeps the amount just typed for a time chosen before the plan is read again', async () => {
		const d = new ChargeDraft();
		const old = { amount: '100', when: 'onend' } as const;
		await d.send('200', 'onend', yes);
		expect(d.amount(old)).toBe('200');
		await d.send('200', 'onstart', yes);
		expect(d.when(old, 'onend')).toBe('onstart');
		// An amount taken out just now does not come back either.
		await d.send(null, 'onstart', yes);
		expect(d.amount(old)).toBeNull();
	});

	it('does not bring back an amount that Undo took out', async () => {
		const d = new ChargeDraft();
		await d.send('1200', 'onend', yes);
		d.settle({ amount: '1200', when: 'onend' });
		d.settle(null);
		expect(d.amount(null)).toBeNull();
		// Undone before the plan was read in between.
		await d.send('1200', 'onend', yes);
		d.settle(null);
		expect(d.amount(null)).toBeNull();
	});

	it('forgets an amount the plan did not take', async () => {
		const d = new ChargeDraft();
		await expect(d.send('1200', 'perday', no)).resolves.toBe(false);
		expect(d.amount(null)).toBeNull();
		expect(d.when(null, 'onend')).toBe('onend');
	});

	it('holds on while an edit is on its way, and keeps a time chosen before any amount', async () => {
		const d = new ChargeDraft();
		let arrive: (ok: boolean) => void = () => undefined;
		const sending = d.send('300', 'onend', () => new Promise((go) => (arrive = go)));
		d.settle(null);
		expect(d.amount(null)).toBe('300');
		arrive(true);
		await sending;
		d.settle({ amount: '300', when: 'onend' });
		d.settle(null);
		d.choose('perday');
		d.settle(null);
		expect(d.when(null, 'onend')).toBe('perday');
		d.settle({ amount: '1', when: 'onstart' });
		expect(d.when({ amount: '1', when: 'onstart' }, 'onend')).toBe('onstart');
	});
});
