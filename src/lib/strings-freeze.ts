// SPDX-License-Identifier: GPL-2.0-or-later
// Copy of the freeze (ADR-0029), which loads with its handlers (tjp/edit/freeze.ts).
import { refusalStrings } from './strings';
import type { FreezeRefusal } from './tjp/edit/types';

export const freezeRefusals = {
	'freeze-early':
		'Work is recorded up to a later day already. Choose a day on or after the status date and after all recorded work.',
	'freeze-alap':
		'A task with work before that day is planned backwards from its end, and TaskJuggler keeps no recorded work on such a task. Set its scheduling to “As soon as possible” first.',
	'freeze-effort-set':
		'A task with work before that day says how much effort is done or left. Remove that first.',
	'freeze-unreadable':
		'The file with the recorded work holds something the app did not write, so it is edited as text.',
	'freeze-scenarios':
		'A scenario takes its recorded work from this one, but its dates before that day are different.',
} satisfies Record<FreezeRefusal, string>;

Object.assign(refusalStrings, freezeRefusals);
