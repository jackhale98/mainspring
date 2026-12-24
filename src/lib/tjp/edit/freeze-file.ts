// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The bookings file of a frozen plan (ADR-0029), `plan-bookings.tji` beside `plan.tjp`: its text, as native
 * `tj3 --freeze` writes it, byte for byte (tests/fixtures/freeze).
 *
 *     supplement resource ann {
 *       booking p.a 2026-01-05-09:00-+0000 + 8.0h,
 *               2026-01-06-09:00-+0000 + 8.0h { overtime 2 }
 *     }
 *
 * - A block for every person and group, also an empty one; a person's work in time order, with a new
 *   `booking` at each change of task, and the scenario in front when it is not the top one.
 * - What native does not write: at the end, `supplement task x { start … }` for the `starts` of the intent, or
 *   `end`, `start` and `scheduled` (in this order: an `end` written last would turn the task around).
 * - `readBookings` takes only this, laid out in any way. Anything else, a comment too, was written by
 *   somebody: null, and the file is edited as text.
 * - `lineOps` turns the old text into the new one by the lines that differ, block by block, so a second
 *   freeze shows in a diff as the days that were added.
 */
import type { TjpFile } from '../document';
import { epochToLocal, offsetAt, type ZoneEnv } from '../values/civil';
import { fileText } from './lines';
import type { EditOp, FrozenItem, FrozenStart, FrozenWork, TaskId, WorkspacePath } from './types';

/** The bookings file of the plan whose main file is `entry`, named as native names it. */
export const bookingsPath = (entry: WorkspacePath): WorkspacePath =>
	entry.replace(/\.tjp$/, '') + '-bookings.tji';

export interface BookingsFile {
	/** In reading order; a person can have several. */
	readonly work: readonly FrozenWork[];
	/** The tasks with dates of their own; the dates are not read, as the next freeze takes the schedule's. */
	readonly dated: readonly TaskId[];
	/** The prefixes used; '' for none. */
	readonly scenarios: ReadonlySet<string>;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** TjTime#to_s of an instant in the plan's zone: `2026-01-05-09:00-+0100`; null without the zone's data. */
export function stamp(epoch: number, zone: ZoneEnv): string | null {
	const d = epochToLocal(epoch, zone);
	const off = offsetAt(zone, epoch);
	if (!d || off === null) return null;
	const min = Math.abs(off) / 60;
	const at = `${two(d.hour)}:${two(d.minute)}`;
	const by = `${off < 0 ? '-' : '+'}${two(Math.floor(min / 60))}${two(min % 60)}`;
	return `${d.year}-${two(d.month)}-${two(d.day)}-${at}-${by}`;
}

/**
 * A length as native writes it: `8.0h`, `3.75h`. TaskJuggler cuts `hours * 3600` off to whole seconds, so it
 * reads some of its own lengths a second short (`4.333333333333333h`, 4:20) and then stops at them, as they
 * do not fit the timing resolution. For those, and only those, the next number up is written.
 */
export function hours(seconds: number): string {
	let h = seconds / 3600;
	if (Math.trunc(h * 3600) !== seconds) h += Number.EPSILON * 2 ** Math.floor(Math.log2(h));
	return `${h}${Number.isInteger(h) ? '.0' : ''}h`;
}

/** The text of the file; `tag` is `actual:` or ''. Null without the zone's data. */
export function printBookings(
	work: readonly FrozenWork[],
	starts: readonly FrozenStart[],
	tag: string,
	zone: ZoneEnv,
): string | null {
	const pad = ' '.repeat(10 + tag.length);
	const dates = new Map<number, string>();
	const date = (epoch: number): string => {
		let d = dates.get(epoch);
		if (d === undefined) dates.set(epoch, (d = stamp(epoch, zone) ?? ''));
		return d;
	};
	const out: string[] = [];
	for (const { resource, items } of work) {
		out.push(`supplement resource ${resource} {`);
		items.forEach((it, i) => {
			const same = (o: FrozenItem | undefined): boolean => o?.task === it.task;
			const head = same(items[i - 1]) ? pad : `  ${tag}booking ${it.task} `;
			const tail = same(items[i + 1]) ? ',' : ' { overtime 2 }';
			out.push(`${head}${date(it.start)} + ${hours(it.end - it.start)}${tail}`);
		});
		out.push('}');
	}
	for (const s of starts)
		out.push(
			`supplement task ${s.task} {`,
			...(s.end === undefined ? [] : [`  ${tag}end ${date(s.end)}`]),
			`  ${tag}start ${date(s.start)}`,
			...(s.end === undefined ? [] : [`  ${tag}scheduled`]),
			'}',
		);
	return [...dates.values()].includes('') ? null : out.map((l) => l + '\n').join('');
}

const STAMP = String.raw`(\d{4})-(\d\d)-(\d\d)-(\d\d):(\d\d)-([+-])(\d\d)(\d\d)`;
const BLOCK = /\s*supplement\s+(resource|task)\s+([A-Za-z_][\w.]*)\s*\{/y;
const BOOKING = /\s*(?:(\w+):)?booking\s+([A-Za-z_][\w.]*)/y;
const PIECE = new RegExp(String.raw`\s*${STAMP}\s*\+\s*(\d+(?:\.\d+)?)h`, 'y');
const NEXT = /\s*(,|\{\s*overtime\s+2\s*\})/y;
/** Also as an edit of the task's dates leaves them. */
const DATED = /\s*(?:(\w+):)?(?:(?:start|end)\s+[\d:+-]+|scheduled\b)/y;
const CLOSE = /\s*\}/y;
const END = /\s*$/y;

function instant(m: RegExpExecArray, at: number): number {
	const n = (i: number): number => Number(m[at + i]);
	const off = (n(6) * 60 + n(7)) * 60 * (m[at + 5] === '-' ? -1 : 1);
	return Date.UTC(n(0), n(1) - 1, n(2), n(3), n(4)) / 1000 - off;
}

/** What the file holds, or null when that is not only what this module writes. */
export function readBookings(text: string): BookingsFile | null {
	let pos = 0;
	const take = (re: RegExp): RegExpExecArray | null => {
		re.lastIndex = pos;
		const m = re.exec(text);
		if (m) pos = re.lastIndex;
		return m;
	};
	const work: FrozenWork[] = [];
	const dated: TaskId[] = [];
	const scenarios = new Set<string>();
	while (!take(END)) {
		const block = take(BLOCK);
		if (!block) return null;
		const id = block[2] as string;
		if (block[1] === 'task') {
			while (!take(CLOSE)) {
				const s = take(DATED);
				if (!s) return null;
				scenarios.add(s[1] ?? '');
			}
			dated.push(id);
			continue;
		}
		const items: FrozenItem[] = [];
		while (!take(CLOSE)) {
			const b = take(BOOKING);
			if (!b) return null;
			scenarios.add(b[1] ?? '');
			for (let more = true; more;) {
				const p = take(PIECE);
				const next = p && take(NEXT);
				if (!p || !next) return null;
				const start = instant(p, 1);
				const length = Math.round(Number(p[9]) * 3600);
				items.push({ task: b[2] as string, start, end: start + length });
				more = next[1] === ',';
			}
		}
		work.push({ resource: id, items });
	}
	return { work, dated, scenarios };
}

/** The lines of a text by block, each block ending with its `}` line; every line with its break. */
function blocks(text: string): string[][] {
	const out: string[][] = [[]];
	for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
		out[out.length - 1]?.push(line);
		if (/^\}\s*$/.test(line)) out.push([]);
	}
	if (out[out.length - 1]?.length === 0) out.pop();
	return out;
}

/** The change from `from` lines to `to` lines at `pos`: from the first line that differs to the last. */
function changed(file: TjpFile, pos: number, from: string[], to: string[]): EditOp[] {
	let a = 0;
	while (a < from.length && a < to.length && from[a] === to[a]) a++;
	let z = 0;
	while (z < from.length - a && z < to.length - a && from.at(-1 - z) === to.at(-1 - z)) z++;
	if (a + z === from.length && a + z === to.length) return [];
	const start = pos + from.slice(0, a).join('').length;
	const end = start + from.slice(a, from.length - z).join('').length;
	const all = { from: 0, to: file.text.length };
	return [
		{
			file: file.path,
			from: start,
			to: end,
			insert: to.slice(a, to.length - z).join(''),
			element: { from: start, to: end },
			// The grammar leaves bookings opaque; this module reads and writes the whole file.
			opaque: [all],
		},
	];
}

/** The ops that make the file say `text` (module comment); none when it does already. */
export function lineOps(file: TjpFile, text: string): EditOp[] {
	const old = fileText(file);
	const want = /\r\n/.test(old) ? text.replace(/\n/g, '\r\n') : text;
	const [a, b] = [blocks(old), blocks(want)];
	const heads = (list: string[][]): string => list.map((x) => x[0]).join('');
	if (heads(a) !== heads(b)) return changed(file, 0, a.flat(), b.flat());
	let pos = 0;
	return a.flatMap((lines, i) => {
		const ops = changed(file, pos, lines, b[i] ?? []);
		pos += lines.join('').length;
		return ops;
	});
}
