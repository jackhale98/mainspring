// SPDX-License-Identifier: GPL-2.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSections, SECTIONS_KEY, setIn } from './sections';

const stored = (text: string | null) => ({ getItem: () => text, setItem: () => {} });

describe('readSections', () => {
	it('is the default for nothing, for text that is no list, and without storage', () => {
		for (const s of [stored(null), stored('{"a":1}'), stored('[oops'), null])
			expect(readSections(s)).toEqual(['why', 'booked']);
	});
	it('keeps a list, also an empty one, and drops names it does not know', () => {
		expect(readSections(stored('[]'))).toEqual([]);
		expect(readSections(stored('["text","gone",3,"set-hours"]'))).toEqual(['text', 'set-hours']);
	});
});

describe('setIn', () => {
	it('names what the plan sets among the section’s settings', () => {
		const f = (key: string, unset: boolean) => ({
			key,
			label: key.toUpperCase(),
			value: '',
			unset,
		});
		const facts = [f('start', false), f('end', true), f('note', false), f('priority', false)];
		expect(setIn(facts, ['start', 'end', 'priority'])).toBe('START, PRIORITY');
		expect(setIn(facts, ['end'])).toBe('');
	});
	it('shows an issue by its number', () => {
		const issue = { key: 'issue', label: 'Issue', value: '#12', unset: false };
		expect(setIn([issue], ['issue'])).toBe('#12');
	});
});

describe('the open sections', () => {
	beforeEach(() => {
		vi.resetModules();
		const map = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => map.get(k) ?? null,
			setItem: (k: string, v: string) => map.set(k, v),
		});
	});
	it('are kept in the browser and read again', async () => {
		const { detailSections } = await import('./sections.svelte');
		expect(detailSections.isOpen('why')).toBe(true);
		detailSections.set('scheduling', true);
		detailSections.set('why', false);
		detailSections.set('health', true);
		expect(JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? '')).toEqual(['booked', 'scheduling']);
		vi.resetModules();
		const again = await import('./sections.svelte');
		expect(again.detailSections.isOpen('scheduling')).toBe(true);
		expect(again.detailSections.isOpen('why')).toBe(false);
	});
});
