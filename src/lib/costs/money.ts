// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Money as the views show it and as a person types it (ADR-0030). Amounts are data: `Intl` writes them in the
 * plan's currency, and what is typed becomes the plain digits the edits take (`1200`, `90.25`). `locale` is
 * the person's own where it is left out.
 */

/** A table's amounts are whole from here up, so that its columns stay short. */
export const WHOLE_FROM = 1000;

export interface Money {
	(amount: number): string;
	/** With its sign, "+€120" or "−€50"; none for zero. */
	signed(amount: number): string;
}

/** `whole`: no cents. Otherwise the currency's own digits (two for most, none for yen). */
export function moneyFormat(currency: string, whole = false, locale?: string): Money {
	const digits: Intl.NumberFormatOptions = whole
		? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
		: {};
	const make = (sign: Intl.NumberFormatOptions): ((n: number) => string) => {
		try {
			const f = new Intl.NumberFormat(locale, {
				style: 'currency',
				currency,
				...digits,
				...sign,
			});
			return (n) => f.format(n);
		} catch {
			// A currency `Intl` does not know is shown as written, after the number.
			const f = new Intl.NumberFormat(locale, {
				minimumFractionDigits: whole ? 0 : 2,
				maximumFractionDigits: whole ? 0 : 2,
				...sign,
			});
			return (n) => (currency === '' ? f.format(n) : `${f.format(n)} ${currency}`);
		}
	};
	// Never "-0", in a currency without cents too.
	const least = 0.5 * 10 ** -(whole ? 0 : centsOf(currency));
	const clean = (n: number): number => (Math.abs(n) < least ? 0 : n);
	const plain = make({});
	const sign = make({ signDisplay: 'exceptZero' });
	const format = ((n: number) => plain(clean(n))) as Money;
	format.signed = (n) => sign(clean(n));
	return format;
}

/** The digits a currency has after its decimal separator: two for most, none for yen. */
function centsOf(currency: string): number {
	try {
		const f = new Intl.NumberFormat('en', { style: 'currency', currency });
		return f.resolvedOptions().maximumFractionDigits ?? 2;
	} catch {
		return 2;
	}
}

/** Whether a set of amounts is large enough to be shown without cents. */
export const isLarge = (amounts: Iterable<number>): boolean => {
	for (const n of amounts) if (Math.abs(n) >= WHOLE_FROM) return true;
	return false;
};

const separators = (locale?: string): { decimal: string; group: string } => {
	const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
	return {
		decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.',
		group: parts.find((p) => p.type === 'group')?.value ?? ',',
	};
};

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What a person typed as the digits of an amount, or null when it is not one. Takes the locale's decimal and
 * group separators; a single point or comma with one or two digits after it is a decimal in every locale,
 * since it cannot group thousands. Three digits after it are thousands to many people, so where the locale
 * reads them as decimals ("1.200" in English) the amount is asked for again rather than taken as 1.2.
 * `currency`: the plan's, which may stand before or behind.
 */
export function parseAmount(typed: string, currency = '', locale?: string): string | null {
	const bare = (s: string): string => s.replace(/[\s\u00a0\u202f]/g, '');
	// Spaces group digits in several locales; a currency sign in front or behind is left out.
	// Either apostrophe groups digits in Switzerland.
	let t = bare(typed)
		.replace(/\u2019/g, "'")
		.replace(/^\p{Sc}|\p{Sc}$/gu, '');
	const name = escaped(bare(currency));
	if (name) t = t.replace(new RegExp(`^${name}|${name}$`, 'iu'), '');
	const { decimal, group: g1 } = separators(locale);
	const group = g1.replace('\u2019', "'");
	const short = /^(\d+)[.,](\d{1,2})$/.exec(t);
	const unsure = /^[1-9]\d{0,2}([.,])\d{3}$/.exec(t);
	if (unsure?.[1] === decimal) return null;
	if (short) t = `${short[1]}.${short[2]}`;
	else {
		const g = escaped(group.trim() === '' ? '' : group);
		const d = escaped(decimal);
		const grouped = g && new RegExp(`^\\d{1,3}(${g}\\d{2,3})*${g}\\d{3}(${d}\\d+)?$`);
		if (grouped && grouped.test(t)) t = t.split(group).join('').replace(decimal, '.');
		else if (new RegExp(`^\\d+(${d}\\d+)?$`).test(t)) t = t.replace(decimal, '.');
		else return null;
	}
	if (!/^\d+(\.\d+)?$/.test(t)) return null;
	const n = t.replace(/^0+(?=\d)/, '');
	return Number.isFinite(Number(n)) ? n : null;
}

/** An amount of the plan's text as a field shows it: the locale's decimal separator, nothing grouped. */
export const typedForm = (amount: string, locale?: string): string =>
	amount.replace('.', separators(locale).decimal);
