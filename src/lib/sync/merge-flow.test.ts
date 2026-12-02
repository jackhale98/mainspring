// SPDX-License-Identifier: GPL-2.0-or-later
// The pure part of the merge flow (merge-flow.ts; phase-4.md 8.3 "earlier choices are kept where
// their subject still exists"): how a new batch of choices joins the stored ones. The flow itself
// runs in controller.merge.test.ts and controller.property.test.ts.
import { describe, expect, it } from 'vitest';
import type { Resolution } from '../tjp/merge/types';
import { withChoices } from './merge-flow';

const r = (conflict: string, take: Resolution['take']): Resolution => ({ conflict, take });

describe('withChoices', () => {
	it('keeps earlier choices and adds the new ones after them', () => {
		expect(withChoices([r('a', 'ours')], [r('b', 'theirs')])).toEqual([
			r('a', 'ours'),
			r('b', 'theirs'),
		]);
	});

	it('lets the last choice for a conflict win, and moves it to the end', () => {
		expect(withChoices([r('a', 'ours'), r('b', 'ours')], [r('a', 'theirs')])).toEqual([
			r('b', 'ours'),
			r('a', 'theirs'),
		]);
		expect(withChoices([], [r('a', 'ours'), r('a', { text: 'mine\n' })])).toEqual([
			r('a', { text: 'mine\n' }),
		]);
	});

	it('changes neither input, and an empty batch changes nothing', () => {
		const old = [r('a', 'both')];
		const out = withChoices(old, []);
		expect(out).toEqual(old);
		expect(out).not.toBe(old);
		expect(old).toEqual([r('a', 'both')]);
	});
});
