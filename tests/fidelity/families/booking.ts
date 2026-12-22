// SPDX-License-Identifier: GPL-2.0-or-later
// addBooking and removeBooking (phase-5.md 5.4). The oracle, written from the spec and the manual:
// - one line in the task, `booking <who> <first day> - <day after the last> { sloppy 2 }`, after the
//   task's bookings, else where `complete` goes (7.2); removing takes a booking's own line;
// - work is done before the status date, by a person, on a task with an effort and nothing under it.
// A generated plan has no bookings and its `now` is the project's start, so a case moves that two
// weeks on first, and to remove a booking it is given one first (`Drawn.prior`). The
// task waits for no other: whether those end before the booking needs the schedule.
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import { insertZone, lineEndOf, rg, type Facts, type StmtF, type TaskF } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family, Region } from './types';
import { isLeaf, leafResources, own } from './util';
import '../../../src/lib/tjp/edit/bookings';

const NOW = '2026-01-19-09:00';
const DAY = 86400;
const iso = (epoch: number): string => new Date(epoch * 1000).toISOString().slice(0, 10);

const bookings = (t: TaskF): StmtF[] => t.stmts.filter((s) => s.key === 'booking' && !s.macro);

/** The task and what is above it. */
function chain(f: Facts, t: TaskF): TaskF[] {
	const up = t.parent === null ? undefined : f.byId.get(t.parent);
	return [t, ...(up ? chain(f, up) : [])];
}

/** Tasks work can be recorded on, whatever the schedule: nothing says when they start. */
function targets(f: Facts): TaskF[] {
	const waits = new Set(
		f.tasks.flatMap((t) =>
			t.stmts
				.filter((s) => s.key === 'precedes')
				.flatMap((s) => (s.items ?? []).map((i) => i.target)),
		),
	);
	const bars = ['start', 'depends', 'precedes', 'end', 'scheduling', 'milestone', 'effortdone'];
	return f.tasks.filter(
		(t) =>
			isLeaf(t) &&
			t.body !== null &&
			own(t, 'effort').length > 0 &&
			chain(f, t).every(
				(x) =>
					!waits.has(x.id) && x.macroWords.size === 0 && !x.stmts.some((s) => bars.includes(s.key)),
			),
	);
}

/** The plan's `now` statement; null when it has none. */
const nowOf = (f: Facts): StmtF | null => (f.project && own(f.project, 'now').pop()) ?? null;

/** Moves a generated plan's status date two weeks on (as long as it was, so no offset moves). */
function later(f: Facts): Change[] {
	const at = nowOf(f)?.value;
	return at ? [{ ...at, insert: NOW }] : [];
}

function drawAdd(f: Facts, rng: Rng): Drawn | null {
	const start = f.frame?.start;
	const people = leafResources(f);
	const now = nowOf(f);
	const free = targets(f).filter((x) => bookings(x).length === 0);
	if (start === undefined || people.length === 0 || !now || free.length === 0) return null;
	const until = f.frameDates ? NOW : now.text;
	const last = Math.floor((Date.parse(until.slice(0, 10)) / 1000 - start) / DAY);
	if (last < 4) return null;
	const from = Math.ceil(start / DAY) * DAY + rng.int(1, Math.min(last - 3, 9)) * DAY;
	const n = rng.int(1, 2);
	const intent = {
		type: 'addBooking' as const,
		task: rng.pick(free).id,
		resource: rng.pick(people),
		start: iso(from),
		end: rng.chance(0.3) ? `+${n}d` : iso(from + n * DAY),
		scenario: null,
	};
	const prior = f.frameDates ? { prior: later(f) } : {};
	const group = f.resTree.find((r) => r.children.length > 0);
	const parent = f.tasks.find((x) => x.children.length > 0);
	const refuse = (more: object, reason: string): Drawn => ({
		intent: { ...intent, ...more },
		mustRefuse: [reason, 'text-only', 'macro-in-body', 'unknown-target'],
		...prior,
	});
	if (group && rng.chance(0.08)) return refuse({ resource: group.id }, 'booking-group');
	if (parent && rng.chance(0.08)) return refuse({ task: parent.id }, 'booking-container');
	if (rng.chance(0.08)) return refuse({ start: iso(start - 9 * DAY) }, 'booking-outside');
	return { intent, ...prior };
}

function drawRemove(f: Facts, rng: Rng): Drawn | null {
	const remove = (task: string, booking: StmtF['range']): EditIntent => ({
		type: 'removeBooking',
		task,
		booking,
		basedOn: 0,
	});
	const all = f.tasks.flatMap((t) => bookings(t).map((s) => ({ t, s })));
	if (all.length > 0) {
		const { t, s } = rng.pick(all);
		return { intent: remove(t.id, s.range) };
	}
	const free = targets(f);
	const people = leafResources(f);
	if (!f.frameDates || !f.frame || free.length === 0 || people.length === 0) return null;
	const { id, body } = rng.pick(free);
	if (!body) return null;
	const days = `${iso(f.frame.start + DAY)} - ${iso(f.frame.start + 3 * DAY)}`;
	const line = `booking ${rng.pick(people)} ${days} { sloppy 2 }`;
	const text = f.texts[body.file] ?? '';
	const lead = `${/\r\n|\r|\n/.exec(text)?.[0] ?? '\n'}  `;
	const at = body.open + lead.length;
	const insert = `${lead}${line}${lead.slice(0, -2)}`;
	return {
		intent: remove(id, rg(body.file, at, at + line.length)),
		// The project header is read before any task, so its change comes first in its file.
		prior: [...later(f), { file: body.file, from: body.open, to: body.open, insert }],
	};
}

/** From a booking's start to the end of the line after it. */
const after = (f: Facts, s: StmtF): StmtF['range'] =>
	rg(s.range.file, s.range.from, lineEndOf(f.texts[s.range.file] ?? '', s.range.to) + 2);

function region(intent: EditIntent, f: Facts): Region {
	if (intent.type === 'addBooking') {
		const t = f.byId.get(intent.task);
		return t ? [...insertZone(f, t, 'complete'), ...bookings(t).map((s) => after(f, s))] : [];
	}
	if (intent.type !== 'removeBooking') return [];
	const { file, from, to } = intent.booking;
	const text = f.texts[file] ?? '';
	const line = Math.max(text.lastIndexOf('\n', from - 1), text.lastIndexOf('\r', from - 1)) + 1;
	return [rg(file, line, lineEndOf(text, to) + 2)];
}

export const bookingFamily: Family = {
	name: 'booking',
	types: ['addBooking', 'removeBooking'],
	draw: (type, f, _sem, rng, aim) =>
		aim ? null : type === 'addBooking' ? drawAdd(f, rng) : drawRemove(f, rng),
	region,
	expect(sem, f, intent) {
		const out = structuredClone(sem);
		if (intent.type !== 'addBooking' && intent.type !== 'removeBooking') return out;
		const item = out.tasks.find((t) => t.id === intent.task);
		if (!item) return out;
		if (intent.type === 'addBooking') {
			const start = Date.parse(`${intent.start}T00:00:00Z`) / 1000;
			const days = /^\+(\d+)d$/.exec(intent.end);
			const end = days ? iso(start + Number(days[1]) * DAY) : intent.end;
			(item.attrs['booking'] ??= []).push(
				`${intent.resource} ${intent.start} - ${end} { sloppy 2 }`,
			);
			return out;
		}
		const at = bookings(f.byId.get(intent.task) as TaskF);
		const i = at.findIndex((s) => s.range.from === intent.booking.from);
		const s = at[i];
		const key = s?.scenario ? `${s.scenario}:booking` : 'booking';
		const nth = at.slice(0, i).filter((x) => x.scenario === s?.scenario).length;
		item.attrs[key]?.splice(nth, 1);
		if (item.attrs[key]?.length === 0) delete item.attrs[key];
		return out;
	},
};
