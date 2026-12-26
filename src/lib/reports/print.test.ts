// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The tables as TaskJuggler writes them, small. That a browser breaks what comes out between rows is
// checked in tests/e2e/reports.spec.ts, on paper.
import { describe, expect, it } from 'vitest';
import { forPaper, paperFor, paperStyle } from './print';

const read = (body: string): Document =>
	new DOMParser().parseFromString(`<!DOCTYPE html><body>${body}</body>`, 'text/html');
const frame = (table: string): string => `<div class="tj_page"><table class="tj_table_frame">
	<tr><td><div class="tj_table_headline">Plan</div></td></tr>
	<tr><td>${table}</td></tr>
	<tr><td><table class="tj_table_legend_frame"><tr><td>Legend</td></tr></table></td></tr></table>
	<div class="copyright">c</div></div>`;
const cell = (text: string): string =>
	`<td class="taskcell1"><table class="tj_table_cell"><tr><td>${text}</td></tr></table></td>`;
const line = (text: string): string =>
	`<tr class="tabline" style="height:21px; font-size:15px;">${cell(text)}</tr>`;
const at = (style: string, cls = 'bar'): string => `<div class="${cls}" style="${style}"></div>`;

describe('a table with a chart', () => {
	const CHART = frame(`<table class="tj_table"><tbody>
		<tr class="tabhead" style="height:39px; "><td class="tabcell">Name</td>
		<td rowspan="4"><div class="tabback" style="width:120px; height:125px; overflow:auto; ">
			<div style="height:105px; width:300px; position:relative; ">
				<div class="tabback dates" style="top:0px;height:39px;width:300px;"></div>
				${at('position:absolute; left:0px; top:40px; width:300px; height:21px;', 'taskcell1')}
				${at('position:absolute; left:10px; top:44px; width:50px; height:12px; ', 'one')}
				${at('position:absolute; left:20px; top:66px; width:50px; height:12px; ', 'two')}
				${at('position:absolute; left:60px; top:50px; width:1px; height:40px; ', 'link')}
				${at('position:absolute; left:60px; top:85px; ', 'tj_arrow_head')}
			</div></div></td></tr>
		${line('a')}${line('b')}${line('c')}</tbody></table>`);
	const doc = read(CHART);
	forPaper(doc);
	const table = doc.querySelector('table.tj_table') as HTMLTableElement;
	const parts = [...table.querySelectorAll<HTMLElement>('tbody .ms_part')];
	const tops = (cls: string) =>
		parts.map((p) => {
			const e = p.querySelector<HTMLElement>(`.${cls}`);
			return e && [e.style.top, e.style.height];
		});

	it('is one plain table: a heading that repeats, with the dates, and a cell of chart for each row', () => {
		expect(doc.querySelector('table.tj_table_frame')).toBeNull();
		expect(table.tHead?.rows).toHaveLength(1);
		expect(table.tHead?.querySelector('.dates')).not.toBeNull();
		expect(table.querySelectorAll('[rowspan]:not([rowspan="1"])')).toHaveLength(0);
		expect([...(table.tBodies[0]?.rows ?? [])].map((r) => r.cells.length)).toEqual([2, 2, 2]);
		// All of the 300 pixels, not the 120 behind a scroll bar; 21 pixels and the rule below them.
		expect(parts.map((p) => [p.style.width, p.style.height])).toEqual(
			Array(3).fill(['300px', '22px']),
		);
	});
	it('has each bar in its row, and a line through two rows in both', () => {
		expect(tops('one')).toEqual([['4px', '12px'], null, null]);
		expect(tops('two')).toEqual([null, ['4px', '12px'], null]);
		// From 50 to 90: 12 pixels in the first row, all 22 of the second and 6 in the third.
		expect(tops('link')).toEqual([
			['10px', '12px'],
			['0px', '22px'],
			['0px', '6px'],
		]);
		expect(tops('tj_arrow_head').map(Boolean)).toEqual([false, false, true]);
	});
	it('keeps the headline and the legend whole', () => {
		expect([...doc.querySelectorAll('.ms_keep')].map((e) => e.textContent?.trim())).toEqual([
			'Plan',
			'Legend',
		]);
	});
});

describe('a table with a calendar', () => {
	const week = (n: string): string => `<td class="busy1">${n}</td><td class="free1"></td>`;
	const doc = read(
		frame(`<table class="tj_table"><tbody>
		<tr class="tabhead" style="height:39px; "><td class="tabcell">Name</td>
		<td rowspan="4"><div class="tabback" style="width:120px; height:125px; overflow:auto; "><div style="width:300px;">
			<table class="tj_table"><tbody>
			<tr class="tabhead" style="height:19px; "><td colspan="2">May</td></tr>
			<tr class="tabhead" style="height:19px; "><td>1</td><td>2</td></tr>
			<tr class="tabline">${week('5.0')}</tr><tr class="tabline">${week('4.0')}</tr></tbody></table></div></div></td></tr>
		${line('ann')}${line('bob')}<tr style="height:20px"><td></td></tr></tbody></table>`),
	);
	forPaper(doc);

	it('takes each row’s days into the row itself, under a heading of two rows', () => {
		const table = doc.querySelector('table.tj_table') as HTMLTableElement;
		const text = (rows: HTMLCollectionOf<HTMLTableRowElement> | undefined) =>
			[...(rows ?? [])].map((r) => [...r.cells].map((c) => c.textContent?.trim()));
		expect(text(table.tHead?.rows)).toEqual([
			['Name', 'May'],
			['1', '2'],
		]);
		expect(table.tHead?.rows[0]?.cells[0]?.rowSpan).toBe(2);
		// The row for the scroll bar is gone.
		expect(text(table.tBodies[0]?.rows)).toEqual([
			['ann', '5.0', ''],
			['bob', '4.0', ''],
		]);
		expect(doc.querySelectorAll('table.tj_table')).toHaveLength(1);
	});
});

describe('the paper', () => {
	it('stays upright where that is enough, turns for a wide table, and shrinks a wider one to fit', () => {
		expect(paperFor(500)).toEqual({ width: 703, scale: 1 });
		expect(paperFor(800).width).toBe(703);
		expect(paperFor(950)).toEqual({ width: 965, scale: 1 });
		expect(paperFor(1930)).toEqual({ width: 965, scale: 0.5 });
		expect(paperFor(9000).scale).toBe(0.35);
		expect(paperStyle(paperFor(500))).toMatch(/^@page \{ size: portrait; margin: 12mm; \}/);
		expect(paperStyle(paperFor(500))).not.toContain('zoom');
		expect(paperStyle(paperFor(1930))).toMatch(/size: landscape[^]*zoom: 0.5000/);
	});
});
