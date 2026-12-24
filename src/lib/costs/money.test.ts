// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { isLarge, moneyFormat, parseAmount, typedForm } from './money';

describe('moneyFormat', () => {
	it('writes the plan currency, whole or with its cents', () => {
		expect(moneyFormat('EUR', false, 'en-US')(1200.5)).toBe('€1,200.50');
		expect(moneyFormat('EUR', true, 'en-US')(1200.5)).toBe('€1,201');
		expect(moneyFormat('JPY', false, 'en-US')(1200)).toBe('¥1,200');
	});

	it('shows a currency Intl does not know as written', () => {
		expect(moneyFormat('Euros', false, 'en-US')(12)).toBe('12.00 Euros');
		expect(moneyFormat('Euros', true, 'en-US')(1234.4)).toBe('1,234 Euros');
		expect(moneyFormat('', true, 'en-US')(5)).toBe('5');
	});

	it('gives a variance its sign, and zero none', () => {
		const f = moneyFormat('USD', true, 'en-US');
		expect(f.signed(120)).toBe('+$120');
		expect(f.signed(-50)).toBe('-$50');
		expect(f.signed(0)).toBe('$0');
		expect(f.signed(-0.001)).toBe('$0');
		expect(f(-0.2)).toBe('$0');
		expect(moneyFormat('JPY', false, 'en-US')(-0.2)).toBe('¥0');
		expect(moneyFormat('USD', false, 'en-US')(-0.2)).toBe('-$0.20');
	});

	it('is large from a thousand, of either sign', () => {
		expect(isLarge([1, 999])).toBe(false);
		expect(isLarge([1, -1000])).toBe(true);
	});
});

describe('parseAmount', () => {
	it('takes the digits of the locale', () => {
		expect(parseAmount('1,200.50', '', 'en-US')).toBe('1200.50');
		expect(parseAmount('1.200,50', '', 'de-DE')).toBe('1200.50');
		expect(parseAmount('1.200', '', 'de-DE')).toBe('1200');
		expect(parseAmount('1 200,5', '', 'fr-FR')).toBe('1200.5');
		expect(parseAmount('1’200', '', 'de-CH')).toBe('1200');
		expect(parseAmount('1,23,456', '', 'en-IN')).toBe('123456');
		expect(parseAmount('€ 450', '', 'en-US')).toBe('450');
		expect(parseAmount('007', '', 'en-US')).toBe('7');
		expect(parseAmount('0.5', '', 'en-US')).toBe('0.5');
	});

	it('takes a short decimal with a point or a comma in any locale', () => {
		expect(parseAmount('90.25', '', 'de-DE')).toBe('90.25');
		expect(parseAmount('62,5', '', 'en-US')).toBe('62.5');
	});

	it('asks again for what could be thousands', () => {
		expect(parseAmount('1.200', '', 'en-US')).toBeNull();
		expect(parseAmount('$1.200', '', 'en-US')).toBeNull();
		expect(parseAmount('1,200', '', 'de-DE')).toBeNull();
		expect(parseAmount('12,500', '', 'fr-FR')).toBeNull();
		// These can be read one way only.
		expect(parseAmount('0.125', '', 'en-US')).toBe('0.125');
		expect(parseAmount('1200.125', '', 'en-US')).toBe('1200.125');
	});

	it('takes the currency of the plan before or behind', () => {
		expect(parseAmount('1200 EUR', 'EUR', 'en-US')).toBe('1200');
		expect(parseAmount('chf 1’200', 'CHF', 'de-CH')).toBe('1200');
		expect(parseAmount('12.50 US Dollar', 'US Dollar', 'en-US')).toBe('12.50');
		expect(parseAmount('1200 USD', 'EUR', 'en-US')).toBeNull();
	});

	it('refuses what is not an amount', () => {
		for (const bad of ['', 'abc', '-5', '1.2.3', '12.', '1,2000', '1,20,0', '5 a day']) {
			expect(parseAmount(bad, '', 'en-US'), bad).toBeNull();
		}
		expect(parseAmount('1,2000', '', 'de-DE')).toBe('1.2000');
	});

	it('writes an amount of the plan back with the locale decimal', () => {
		expect(typedForm('90.25', 'de-DE')).toBe('90,25');
		expect(typedForm('1200', 'en-US')).toBe('1200');
	});
});
