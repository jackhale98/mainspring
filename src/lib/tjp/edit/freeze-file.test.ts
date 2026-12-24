// SPDX-License-Identifier: GPL-2.0-or-later
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bookingsPath, hours, lineOps, printBookings, readBookings, stamp } from './freeze-file';
import { DIR, read, ZONES } from './freeze-testing';
import { setup } from './testing';

const NATIVE = fs.readdirSync(DIR).filter((f) => f.endsWith('-bookings.tji'));
const zoneOf = (name: string): string =>
	/timezone "([^"]+)"/.exec(read(`${name.split('-')[0]}.tjp`))?.[1] ?? 'UTC';

describe('the bookings file', () => {
	it.each(NATIVE)('%s: read and written again byte for byte', (name) => {
		const text = read(name);
		const got = readBookings(text);
		if (!got) throw new Error('not read');
		const tag = [...got.scenarios].find((s) => s !== '');
		const zone = { zone: zoneOf(name), zones: ZONES };
		expect(printBookings(got.work, [], tag ? `${tag}:` : '', zone)).toBe(text);
	});

	it('is named after the main file', () => {
		expect(bookingsPath('sub/plan.tjp')).toBe('sub/plan-bookings.tji');
	});

	it('writes lengths and instants as native does, in the plan’s zone', () => {
		expect([28800, 13500, 300].map(hours)).toEqual(['8.0h', '3.75h', '0.08333333333333333h']);
		const at = Date.UTC(2026, 6, 1, 7) / 1000;
		const env = (zone: string) => ({ zone, zones: ZONES });
		expect(stamp(at, env('Europe/Berlin'))).toBe('2026-07-01-09:00-+0200');
		expect(stamp(at, env('America/St_Johns'))).toBe('2026-07-01-04:30--0230');
	});

	it('writes the next number up where TaskJuggler would read a second less', () => {
		// 4:20 is 4.333333333333333 to native, which its own reader takes for 15599 seconds.
		expect(Math.trunc((15600 / 3600) * 3600)).toBe(15599);
		expect(hours(15600)).toBe('4.333333333333334h');
	});

	it('writes every whole minute up to a day so that TaskJuggler and the app read it', () => {
		for (let s = 60; s <= 86400; s += 60) {
			expect(Math.trunc(parseFloat(hours(s)) * 3600)).toBe(s);
			const line = `supplement resource a {\n  booking t 2026-01-05-09:00-+0000 + ${hours(s)} { overtime 2 }\n}\n`;
			const it0 = readBookings(line)?.work[0]?.items[0];
			expect((it0?.end ?? 0) - (it0?.start ?? 0)).toBe(s);
		}
	});

	it('reads a length native wrote too short as what it stands for', () => {
		const text =
			'supplement resource a {\n  booking t 2026-01-05-12:50-+0000 + 4.333333333333333h { overtime 2 }\n}\n';
		const [got] = readBookings(text)?.work[0]?.items ?? [];
		expect((got?.end ?? 0) - (got?.start ?? 0)).toBe(15600);
	});

	it.each([
		'# mine\n',
		'supplement resource a { email "a@b" }\n',
		'supplement resource a { booking t 2026-01-05-09:00 + 8.0h { overtime 2 } }\n',
		'supplement resource a { booking t 2026-01-05-09:00-+0000 + 8.0h { sloppy 2 } }\n',
		'supplement resource a { booking t 2026-01-05-09:00-+0000 + 8.0h }\n',
		'supplement task a { effort 5d }\n',
		'supplement resource a {\n',
		'${x}\n',
	])('is not one with %j', (text) => {
		expect(readBookings(text)).toBeNull();
	});

	it('writes dates of its own for a task, and reads them back however an edit left them', () => {
		const starts = [
			{ task: 'a', start: Date.UTC(2026, 0, 5) / 1000 },
			{ task: 'g.b', start: Date.UTC(2026, 0, 5) / 1000, end: Date.UTC(2026, 0, 6, 17) / 1000 },
		];
		const text = printBookings([], starts, 'act:', { zone: 'UTC' });
		expect(text).toBe(`supplement task a {
  act:start 2026-01-05-00:00-+0000
}
supplement task g.b {
  act:end 2026-01-06-17:00-+0000
  act:start 2026-01-05-00:00-+0000
  act:scheduled
}
`);
		expect(readBookings(text ?? '')).toEqual({
			work: [],
			dated: ['a', 'g.b'],
			scenarios: new Set(['act']),
		});
		const edited = 'supplement task a {\n  start 2026-01-06\n}\nsupplement task b {\n}\n';
		expect(readBookings(edited)?.dated).toEqual(['a', 'b']);
	});

	it('changes only the lines that differ, in the file’s own line breaks', () => {
		const text = 'supplement resource a {\n  1\n  2\n}\nsupplement resource b {\n  3\n}\n';
		const next = text.replace('2', '2b\n  2c').replace('3', '3b');
		for (const nl of ['\n', '\r\n']) {
			const { snap } = setup({ 'plan.tjp': '', 'f.tji': text.replace(/\n/g, nl) });
			const file = snap.files.get('f.tji');
			if (!file) throw new Error('no file');
			const ops = lineOps(file, next);
			expect(ops.map((o) => o.insert)).toEqual([`  2b${nl}  2c${nl}`, `  3b${nl}`]);
			expect(lineOps(file, text)).toEqual([]);
		}
	});
});
