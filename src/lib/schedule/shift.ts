// SPDX-License-Identifier: GPL-2.0-or-later
/** How far a date moved, in words: on the Gantt's bars and in the list of what moved. */
import type { Minutes } from '../../engine/protocol';
import { shiftStrings as S } from '../strings';

const DAY = 1440;

/** "+3 days", "−2 hours"; null when it is the same minute. */
export function shift(from: Minutes, to: Minutes): string | null {
	const by = Math.abs(to - from);
	if (by === 0) return null;
	const later = to > from;
	if (by >= DAY) return S.shift(Math.round(by / DAY), 'day', later);
	if (by >= 60) return S.shift(Math.round(by / 60), 'hour', later);
	return S.soon(later);
}
