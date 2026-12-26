// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A report laid out for paper, for the browser's own print dialog and its "Save as PDF" (ADR-0031 #4).
 *
 * A browser breaks a plain table between two rows and repeats its heading on every page, on any paper.
 * It cannot do that for a table with a chart or a calendar beside it: TaskJuggler writes that as one
 * cell that spans every row, so a page break cuts through a bar and the next page has no dates. So here
 * every row gets its own part of it, and the table is a plain one: a calendar's cells move into the row
 * they belong to, and a chart is cut at the rows by the sizes TaskJuggler wrote (`top:62px;height:21px`).
 */

/** What fits beside margins of 12 mm on both A4 and Letter, in CSS pixels. */
export const PORTRAIT = 703;
export const LANDSCAPE = 965;
/** Down to this scale a table stays upright, where more rows fit. */
const UPRIGHT = 0.8;
/** The smallest a wide report is made; a wider one loses its right end, as on any printer. */
const SMALLEST = 0.35;
/** The line between two rows, `cellspacing="1"`. */
const RULE = 1;

const RULES = '#d5dbe3';
const PRINT = `
html, body { background: #fff; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.tj_page { margin: 0; }
.ms_frame { width: max-content; max-width: 100%; text-align: left; font-size: 13px; }
thead { display: table-header-group; }
.tj_table tr, .ms_keep, h1, h2, h3 { break-inside: avoid; }
h1, h2, h3, .tj_table_headline { break-after: avoid; }
.copyright { break-before: avoid; margin-top: 8px; }
.ms_frame .tj_table { background: none; border-spacing: 0; }
.ms_frame .tj_table > * > tr > td, .ms_part { box-shadow: inset -1px -1px ${RULES}; }
.ms_frame .tj_table > * > tr > td.ms_cut { box-shadow: none; }
.ms_part { position: relative; overflow: hidden; }
a { color: inherit; text-decoration: none; }
`;

const px = (e: Element | null | undefined, property: string): number => {
	const found = new RegExp(`(?:^|[;\\s])${property}:\\s*(-?[\\d.]+)px`).exec(
		e?.getAttribute('style') ?? '',
	);
	return found ? Number(found[1]) : 0;
};

/** The paper for a report that turned out `wide` pixels wide when it was laid out `PORTRAIT` wide. */
export function paperFor(wide: number): { width: number; scale: number } {
	if (wide <= PORTRAIT + 2) return { width: PORTRAIT, scale: 1 };
	if (wide <= PORTRAIT / UPRIGHT) return { width: PORTRAIT, scale: PORTRAIT / wide };
	return { width: LANDSCAPE, scale: Math.max(SMALLEST, Math.min(1, LANDSCAPE / wide)) };
}

/** The rules for paper; before the paper is chosen, without its size. */
export function paperStyle(paper?: { readonly width: number; readonly scale: number }): string {
	if (!paper) return PRINT;
	const size = paper.width === PORTRAIT ? 'portrait' : 'landscape';
	const zoom = paper.scale < 1 ? `body { zoom: ${paper.scale.toFixed(4)}; }\n` : '';
	return `@page { size: ${size}; margin: 12mm; }\n${zoom}${PRINT}`;
}

/** Changes the page (page.ts `savedDocument`) into one that a browser can break between any two rows. */
export function forPaper(doc: Document): void {
	for (const frame of doc.querySelectorAll<HTMLTableElement>('table.tj_table_frame'))
		unframe(doc, frame);
	for (const table of doc.querySelectorAll<HTMLTableElement>('table.tj_table')) {
		if (table.parentElement?.closest('table.tj_table')) continue;
		const rows = ownRows(table);
		const n = rows.findIndex((r) => !r.classList.contains('tabhead'));
		const head = n < 0 ? rows : rows.slice(0, n);
		const lines = rows.filter((r) => r.classList.contains('tabline'));
		for (const cell of head.flatMap((r) => [...r.cells])) {
			const inner = cell.querySelector<HTMLElement>(':scope > div.tabback > div');
			if (!inner) continue;
			const calendar = inner.querySelector<HTMLTableElement>(':scope > table.tj_table');
			if (calendar) mergeCalendar(cell, calendar, head, lines);
			else cutChart(cell, inner, lines);
		}
		// The row under a calendar was the place of its scroll bar.
		for (const r of rows) if (!head.includes(r) && !lines.includes(r)) r.remove();
		const top = doc.createElement('thead');
		top.append(...head);
		table.prepend(top);
	}
}

const ownRows = (table: HTMLTableElement): HTMLTableRowElement[] =>
	[...table.rows].filter((r) => r.closest('table') === table);

/** The headline, the table and the legend out of the table around them, which holds them together. */
function unframe(doc: Document, frame: HTMLTableElement): void {
	const out = doc.createElement('div');
	out.className = 'ms_frame';
	for (const row of ownRows(frame)) {
		const part = doc.createElement('div');
		part.append(...(row.cells[0]?.childNodes ?? []));
		if (!part.querySelector('table.tj_table')) part.className = 'ms_keep';
		out.append(part);
	}
	frame.replaceWith(out);
}

function mergeCalendar(
	cell: HTMLTableCellElement,
	calendar: HTMLTableElement,
	head: HTMLTableRowElement[],
	lines: readonly HTMLTableRowElement[],
): void {
	const rows = ownRows(calendar);
	const dates = rows.filter((r) => r.classList.contains('tabhead'));
	const row = head[0] as HTMLTableRowElement;
	// Months over weeks: the heading gets a second row, and what is beside it spans both.
	while (head.length < dates.length) {
		const more = row.cloneNode(false) as HTMLTableRowElement;
		for (const c of head.at(-1)?.cells ?? []) if (c !== cell) c.rowSpan = head.length + 1;
		(head.at(-1) as HTMLTableRowElement).after(more);
		head.push(more);
	}
	dates.forEach((from, i) => {
		const small = from.getAttribute('style') ?? '';
		const to = head[i] as HTMLTableRowElement;
		to.style.height = `${px(from, 'height')}px`;
		for (const c of [...from.cells]) {
			c.style.cssText += small;
			if (i === 0) cell.before(c);
			else to.append(c);
		}
	});
	rows.filter((r) => !dates.includes(r)).forEach((from, i) => lines[i]?.append(...from.cells));
	cell.remove();
}

function cutChart(
	cell: HTMLTableCellElement,
	inner: HTMLElement,
	lines: readonly HTMLTableRowElement[],
): void {
	const doc = cell.ownerDocument;
	const width = px(inner, 'width');
	const part = (height: number, content: readonly Node[]): HTMLElement => {
		const div = doc.createElement('div');
		div.className = 'ms_part';
		div.style.cssText = `width:${width}px;height:${height}px;font-size:10px`;
		div.append(...content);
		return div;
	};
	const [dates, ...pieces] = [...inner.children] as HTMLElement[];
	// There is no space between the rows on paper, so that lines and arrows go through: each is a rule higher.
	let y = px(dates, 'height') + RULE;
	const spans = lines.map((line) => {
		const from = y;
		y += px(line, 'height') + RULE;
		line.style.height = `${y - from}px`;
		return { from, to: y, content: [] as HTMLElement[] };
	});
	let at = 0;
	for (const piece of pieces) {
		const top = px(piece, 'top');
		// An arrow's head has no height of its own: its borders are 10 px.
		const bottom = top + (px(piece, 'height') || 10);
		// The rows' own pieces come in order; lines and arrows after them start anywhere.
		if ((spans[at]?.from ?? Infinity) > top) at = 0;
		while (at < spans.length && (spans[at] as { to: number }).to <= top) at++;
		for (let i = at; i < spans.length && (spans[i] as { from: number }).from < bottom; i++) {
			const span = spans[i] as (typeof spans)[number];
			const copy = piece.cloneNode(true) as HTMLElement;
			const plain = piece.childElementCount === 0 && px(piece, 'height') > 0;
			const from = plain ? Math.max(top, span.from) : top;
			copy.style.top = `${from - span.from}px`;
			if (plain) copy.style.height = `${Math.min(bottom, span.to) - from}px`;
			else if (px(piece, 'height') > 0) copy.style.height = `${span.to - span.from}px`;
			span.content.push(copy);
		}
	}
	lines.forEach((line, i) => {
		const span = spans[i] as (typeof spans)[number];
		line.insertCell().append(part(span.to - span.from, span.content));
		(line.lastElementChild as HTMLElement).className = 'ms_cut';
	});
	cell.rowSpan = 1;
	cell.replaceChildren(part(px(dates, 'height') + RULE, dates ? [dates] : []));
}
