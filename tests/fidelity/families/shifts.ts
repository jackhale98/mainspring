// SPDX-License-Identifier: GPL-2.0-or-later
// addShift, assignShift and removeShift (phase-5.md 5.4). The oracle:
// - a shift is one declaration at file level, after the last one or after the project header, which no
//   reader here knows (`Sem` has no shifts), so the text itself is checked;
// - a person's `shifts` is a list of `<shift> <first day> - <day after the last>` by date, in a
//   statement by the place of `workinghours`, above everything below the person;
// - taking days off leaves what is before and after them.
// Only people whose shifts are written with whole days, in one statement, and with none above them. A
// generated plan has no shifts, so a case gives it two, and the person one to take off or to go beside.
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import { lineEndOf, stmtZone, type Facts, type StmtF, type TaskF } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Drawn, Family } from './types';
import { firstZone, giveLine, own } from './util';
import '../../../src/lib/tjp/edit/shifts';

type Days = Extract<EditIntent, { type: 'assignShift' | 'removeShift' }>;
const DAY = 86400;
const iso = (epoch: number): string => new Date(epoch * 1000).toISOString().slice(0, 10);
const HOURS = 'workinghours mon - fri 7:00 - 12:00, 13:00 - 18:00';
const DECLARED = ['fid_a', 'fid_b'].map((id) => `shift ${id} "Shift" { ${HOURS} }`);

const last = (t: TaskF): StmtF | undefined => own(t, 'shifts').pop();
const ITEM = /^(\w+) (\d{4}-\d\d-\d\d) - (\d{4}-\d\d-\d\d)$/;
type Span = readonly [shift: string, start: string, end: string];

/** The items of a list, or null when one is written another way. */
function items(text: string): Span[] | null {
	const out: Span[] = [];
	for (const part of text.split(',')) {
		const m = ITEM.exec(part.trim().replace(/\s+/g, ' '));
		if (!m) return null;
		out.push([m[1] as string, m[2] as string, m[3] as string]);
	}
	return out;
}

const simple = (f: Facts, t: TaskF): boolean => {
	const all = t.stmts.filter((s) => s.key === 'shifts' || s.key === 'shift');
	const up = t.parent === null ? undefined : f.resById.get(t.parent);
	return (
		t.macroWords.size === 0 &&
		all.length < 2 &&
		all.every((s) => s.scenario === null && s.key === 'shifts' && items(s.text) !== null) &&
		(!up || (!up.stmts.some((s) => /^shifts?$/.test(s.key)) && simple(f, up)))
	);
};

/** The line after the project header, where a generated plan's shifts go. */
function top(f: Facts): Change | null {
	const p = f.project?.block;
	if (!p) return null;
	const text = f.texts[p.file] ?? '';
	const eol = /\r\n|\r|\n/.exec(text)?.[0] ?? '\n';
	const at = lineEndOf(text, p.to);
	return { file: p.file, from: at, to: at, insert: DECLARED.map((d) => eol + d).join('') };
}

function drawAdd(f: Facts, rng: Rng): Drawn | null {
	if (!f.project) return null;
	const prior = top(f);
	const day = (d: 'mon' | 'tue' | 'sat') =>
		[d, d === 'sat' ? [] : [['08:00', '12:00'] as const]] as const;
	const intent: EditIntent = {
		type: 'addShift',
		id: 'fid_c',
		name: 'New shift',
		hours: [day('mon'), day('tue'), ...(rng.chance(0.5) ? [day('sat')] : [])],
	};
	if (!f.frameDates || !prior || rng.chance(0.5)) return { intent };
	if (rng.chance(0.15))
		return {
			intent: { ...intent, id: 'fid_a' },
			mustRefuse: ['id-collision', 'macro-in-body'],
			prior: [prior],
		};
	return { intent, prior: [prior] };
}

function drawDays(type: Days['type'], f: Facts, rng: Rng): Drawn | null {
	const people = f.resTree.filter((r) => simple(f, r));
	if (!f.frame || people.length === 0) return null;
	const r = rng.pick(people);
	const first = Math.ceil(f.frame.start / DAY) * DAY;
	const day = (n: number): string => iso(first + n * DAY);
	const span = (from: number, to: number): { start: string; end: string } => ({
		start: day(from),
		end: day(to),
	});
	const base = { type, resource: r.id, shift: 'fid_a' };
	if (!f.frameDates) {
		// The golden plans with shifts: a list as it is, or the first of a person.
		const there = items(last(r)?.text ?? '')?.[0];
		if (type === 'removeShift')
			return there
				? { intent: { ...base, type, shift: there[0], start: there[1], end: there[2] } }
				: null;
		const decl = f.topElems[r.block.file]?.find((e) => e.key === 'shift' && e.to <= r.block.from);
		const id = decl && /^shift\s+(\w+)/.exec((f.texts[r.block.file] ?? '').slice(decl.from))?.[1];
		return id && !last(r) ? { intent: { ...base, shift: id, ...span(1, 4) } } : null;
	}
	const decls = top(f);
	if (!decls) return null;
	const given = giveLine(f, r.body, `shifts fid_a ${day(7)} - ${day(14)}`);
	if (!given)
		return type === 'assignShift' ? { intent: { ...base, ...span(1, 9) }, prior: [decls] } : null;
	const prior = [decls, given.change];
	if (type === 'removeShift') {
		const at = rng.pick([span(7, 14), span(5, 20), span(5, 9), span(9, 14), span(9, 11)]);
		return { intent: { ...base, ...at }, prior };
	}
	if (rng.chance(0.4)) return { intent: { ...base, ...span(2, 6) }, prior: [decls] };
	const at = rng.pick([span(0, 7), span(1, 4), span(14, 21), span(20, 22)]);
	if (rng.chance(0.15))
		return {
			intent: { ...base, shift: 'fid_b', ...span(9, 16) },
			mustRefuse: ['conflicting-attribute', 'macro-in-body', 'text-only'],
			prior,
		};
	return { intent: { ...base, shift: rng.pick(['fid_a', 'fid_b']), ...at }, prior };
}

/** One declaration, after the last shift of its file or the project header. */
function declared(c: Change, f: Facts): boolean {
	const tops = f.topElems[c.file] ?? [];
	const after = tops.filter((e) => e.key === 'shift').pop()?.to ?? f.project?.block.to ?? 0;
	const end = lineEndOf(f.texts[c.file] ?? '', after) + 2;
	const words = c.insert.trim().replace(/\s+/g, ' ');
	return (
		c.from === c.to &&
		after <= c.from &&
		c.from <= end &&
		/^shift fid_c "New shift" \{ workinghours mon, tue 8:00 - 12:00( workinghours sat off)? \}$/.test(
			words,
		)
	);
}

export const shiftsFamily: Family = {
	name: 'shifts',
	types: ['addShift', 'assignShift', 'removeShift'],
	draw: (type, f, _sem, rng, aim) =>
		aim ? null : type === 'addShift' ? drawAdd(f, rng) : drawDays(type as Days['type'], f, rng),
	region(intent, f) {
		if (intent.type === 'addShift') return declared;
		const r = 'resource' in intent ? f.resById.get(intent.resource) : undefined;
		const s = r && last(r);
		return r ? (s ? stmtZone(f, s) : firstZone(f, r, 'resource')) : [];
	},
	expect(sem, f, intent) {
		const out = structuredClone(sem);
		if (intent.type !== 'assignShift' && intent.type !== 'removeShift') return out;
		const item = out.resources.find((x) => x.id === intent.resource);
		const r = f.resById.get(intent.resource);
		if (!item || !r) return out;
		const was = items(last(r)?.text ?? '') ?? [];
		const { shift, start, end } = intent;
		const now: Span[] =
			intent.type === 'assignShift'
				? [...was, [shift, start, end] as const].sort((a, b) => (a[1] < b[1] ? -1 : 1))
				: was.flatMap((i): Span[] => {
						const [id, from, to] = i;
						if (id !== shift || to <= start || end <= from) return [i];
						const left: Span = [id, from, start];
						const right: Span = [id, end, to];
						return [left, right].filter(([, a, b]) => a < b);
					});
		if (now.length > 0)
			item.attrs['shifts'] = [now.map(([i, a, b]) => `${i} ${a} - ${b}`).join(', ')];
		else delete item.attrs['shifts'];
		return out;
	},
};
