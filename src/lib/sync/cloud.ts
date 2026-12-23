// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Plans in OneDrive and Dropbox (ADR-0028): the parts of the sync controller only they need, in a
 * chunk of their own that attach.ts loads for such a plan. A folder's and GitHub's never load it.
 * traits.ts says what they do; cloud-flow.ts is how, cloud-timers.ts when.
 */
import { CloudFlow } from './cloud-flow';
import { CloudTimers, type TimerOptions } from './cloud-timers';
import type { SyncCore } from './core';

export interface CloudParts {
	flow(core: SyncCore): CloudFlow;
	timers(o: TimerOptions): CloudTimers;
}

export const cloudParts: CloudParts = {
	flow: (core) => new CloudFlow(core),
	timers: (o) => new CloudTimers(o),
};

export type { CloudFlow, CloudTimers };
