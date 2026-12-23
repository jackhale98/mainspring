// SPDX-License-Identifier: GPL-2.0-or-later
import { expect, it } from 'vitest';
import { CHANGED, importStrings, LEFT_OUT } from './strings-import';

it('the report has each kind of note once', () => {
	const all = [...LEFT_OUT, ...CHANGED];
	expect(new Set(all).size).toBe(all.length);
	expect([...all].sort()).toEqual(Object.keys(importStrings.note).sort());
});
