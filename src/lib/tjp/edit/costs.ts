// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The edits of costs (ADR-0030), which load late: importing this module adds the handlers of the seven intents
 * (costs-plan.ts, costs-task.ts), the texts of their refusals, and what new and moved tasks need
 * (costs-move.ts). costs-types.ts says when to import it, and how a view uses it all.
 */
import '../../strings-costs';
import { lateEditNames } from '../../strings-edit-names';
import { addHandlers, type IntentHandler } from './apply';
import './batch';
import './costs-move';
import { COST_PLAN_HANDLERS } from './costs-plan';
import { COST_TASK_HANDLERS } from './costs-task';
import type { CostIntent } from './costs-types';

export const COST_HANDLERS: { readonly [K in CostIntent['type']]: IntentHandler<K> } = {
	...COST_PLAN_HANDLERS,
	...COST_TASK_HANDLERS,
};

addHandlers(COST_HANDLERS, lateEditNames);
