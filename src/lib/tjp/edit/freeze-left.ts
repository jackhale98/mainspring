// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The tasks whose recorded progress is behind what a freeze records, and their "Work left" (ADR-0029): all of
 * the time before the date counts as worked, so a task at 50% whose planned time is over is finished in a
 * frozen plan. The new effort is what is booked and what is left, together.
 */
import { APART } from '../../tracking/expected';
import { parseDuration, workingSlots } from '../values';
import { topScenario } from './dep-graph';
import { planContext } from './freeze';
import { laterThan } from './freeze-out';
import { effortOf, ready, sizeOf, type Reading, type Row } from './freeze-read';
import type { BehindTask, FreezeAsk, FreezePlan } from './freeze-types';
import { isRefused, refused, type IntentOf, type Refused, type TaskId } from './types';

/** Hours of effort without the noise of adding thirds up. */
const hoursOf = (read: Reading, slots: number): number =>
	Math.round((slots * read.slot) / 36) / 100;

/** The effort of a task as the text has it: its value and its slots; null for one a macro writes. */
function writtenEffort(ask: FreezeAsk, row: Row) {
	const v = sizeOf(row)?.value;
	const text = v ? (ask.ws.files.get(v.file)?.text.sliceString(v.from, v.to) ?? '') : '';
	const d = parseDuration(text.trim());
	return d.ok && !sizeOf(row)?.textOnly ? { text: text.trim(), d: d.value } : null;
}

export function behindTasks(ask: FreezeAsk, read: Reading): BehindTask[] {
	const out: BehindTask[] = [];
	for (const [task, row] of read.rows) {
		const { complete, start, end } = row.r;
		if (complete === null || start === null || end === null) continue;
		const effort = sizeOf(row)?.keyword === 'effort';
		const [from, to] = [read.base + start * 60, read.base + end * 60];
		const share =
			to <= read.until
				? 1
				: effort
					? effortOf(read, row.past) / effortOf(read, row.all)
					: Math.max(0, read.until - from) / (to - from);
		const expected = Math.round(share * 100);
		if (row.past.length === 0 || expected - complete < APART) continue;
		const written = effort ? writtenEffort(ask, row) : null;
		const by = [...laterThan(ask.ws, ask.index, task, true)].filter(
			(t) => read.rows.get(t)?.past.length,
		);
		const why = !effort ? 'no-effort' : !written ? 'text-only' : by.length ? 'successor' : null;
		const amount = written ? Math.round(written.d.amount.value * (100 - complete)) / 100 : 0;
		out.push({
			task,
			complete,
			expected,
			booked: hoursOf(read, effortOf(read, row.past)),
			effort: written?.text ?? '',
			left: why || !written ? '' : `${amount}${written.d.unit}`,
			blocked: why ? { why, by: why === 'successor' ? by : [] } : null,
		});
	}
	return out;
}

/** `slots` in the unit the effort was written in, or in minutes, which always fit. */
function sizeText(slots: number, unit: string, c: ReturnType<typeof planContext>): string {
	const one = parseDuration(`1000${unit}`);
	const per = one.ok ? workingSlots(one.value, c) / 1000 : 0;
	const text = `${Math.round((slots / per) * 100) / 100}${unit}`;
	const d = parseDuration(text);
	return d.ok && workingSlots(d.value, c) === slots ? text : `${(slots * c.granularity) / 60}min`;
}

export function withWorkLeft(
	ask: FreezeAsk,
	plan: FreezePlan,
	left: ReadonlyMap<TaskId, string>,
): IntentOf<'freeze'> | IntentOf<'batch'> | Refused {
	const got = ready(ask);
	if (isRefused(got)) return got;
	const c = planContext(ask);
	const steps: IntentOf<'setAttr'>[] = [];
	for (const [task, text] of left) {
		const wrong = refused('invalid-value', [], { affects: [task] });
		const row = got.read.rows.get(task);
		const written = row && writtenEffort(ask, row);
		const d = parseDuration(text.trim());
		if (!written || !d.ok || plan.behind.find((b) => b.task === task)?.blocked !== null)
			return wrong;
		const booked = Math.ceil(effortOf(got.read, row.past) - 1e-6);
		const slots = booked + workingSlots(d.value, c);
		if (!(slots > 0) || d.value.amount.value < 0) return wrong;
		const value = sizeText(slots, written.d.unit, c);
		const attr = { type: 'setAttr' as const, task, attr: 'effort' as const, value };
		steps.push(
			plan.scenario === topScenario(ask.index) ? attr : { ...attr, scenario: plan.scenario },
		);
	}
	return steps.length === 0 ? plan.intent : { type: 'batch', intents: [...steps, plan.intent] };
}
