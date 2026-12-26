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
/** The smallest a wide report is made: under it nobody reads it. A wider one loses its right end (`cut`). */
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
export function paperFor(wide: number): { width: number; scale: number; cut: boolean } {
	if (wide <= PORTRAIT + 2) return { width: PORTRAIT, scale: 1, cut: false };
	if (wide <= PORTRAIT / UPRIGHT) return { width: PORTRAIT, scale: PORTRAIT / wide, cut: false };
	const scale = Math.max(SMALLEST, Math.min(1, LANDSCAPE / wide));
	return { width: LANDSCAPE, scale, cut: wide * scale > LANDSCAPE + 2 };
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
		// TaskJuggler makes none without a heading; an author's own HTML can have one.
		if (head.length === 0) continue;
		const lines = rows.filter((r) => r.classList.contains('tabline'));
		columns(head, lines);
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
		part.append(...[...row.cells].flatMap((c) => [...c.childNodes]));
		if (!part.querySelector('table.tj_table')) part.className = 'ms_keep';
		out.append(part);
	}
	frame.replaceWith(out);
}

/** What a heading's cell holds instead of a plain title: a calendar's or a chart's own box. */
const boxOf = (cell: Element): HTMLElement | null =>
	cell.querySelector<HTMLElement>(':scope > div.tabback > div');
const calendarOf = (box: Element): HTMLTableElement | null =>
	box.querySelector<HTMLTableElement>(':scope > table.tj_table');
const datesOf = (calendar: HTMLTableElement): HTMLTableRowElement[] =>
	ownRows(calendar).filter((r) => r.classList.contains('tabhead'));

/**
 * Puts what stands in one cell beside all the rows into the rows, column by column, so that every row's
 * cells stay in the order of the heading's: a plan may name a column after its calendar or chart.
 */
function columns(head: HTMLTableRowElement[], lines: readonly HTMLTableRowElement[]): void {
	const cells = head.flatMap((r) => [...r.cells]);
	const calendars = cells.map((c) => boxOf(c)).map((box) => (box ? calendarOf(box) : null));
	// Months over weeks: the heading gets a second row, and what is beside it spans both.
	const deep = Math.max(1, ...calendars.map((c) => (c ? datesOf(c).length : 1)));
	while (head.length < deep) {
		const more = (head[0] as HTMLTableRowElement).cloneNode(false) as HTMLTableRowElement;
		(head.at(-1) as HTMLTableRowElement).after(more);
		head.push(more);
	}
	const column = columnsOf(
		lines,
		cells.flatMap((c, n) => (boxOf(c) ? [] : [n])),
	);
	cells.forEach((cell, n) => {
		const put: Put = (i, content) => {
			const line = lines[i];
			const next = [...(line?.cells ?? [])].find((c) => (column.get(c) ?? -1) > n) ?? null;
			for (const c of content) line?.insertBefore(c, next);
		};
		const box = boxOf(cell);
		const calendar = calendars[n];
		if (box && calendar) mergeCalendar(cell, calendar, head, put);
		else {
			if (box) cutChart(cell, box, lines, put);
			cell.rowSpan = head.length;
		}
	});
}

/** Puts cells into a row, at the column the box stands in. */
type Put = (line: number, content: readonly Element[]) => void;

/** The heading each cell stands under. With several scenarios a name spans their rows, so the later ones have fewer cells. */
function columnsOf(
	lines: readonly HTMLTableRowElement[],
	plain: readonly number[],
): Map<Element, number> {
	const found = new Map<Element, number>();
	/** For each plain column, the first row a cell from above does not reach. */
	const free = plain.map(() => 0);
	lines.forEach((line, i) => {
		let k = 0;
		for (const c of line.cells) {
			while (k < plain.length && (free[k] as number) > i) k++;
			found.set(c, plain[k] ?? Infinity);
			for (let n = 0; n < c.colSpan && k < plain.length; n++) free[k++] = i + c.rowSpan;
		}
	});
	return found;
}

function mergeCalendar(
	cell: HTMLTableCellElement,
	calendar: HTMLTableElement,
	head: readonly HTMLTableRowElement[],
	put: Put,
): void {
	const dates = datesOf(calendar);
	dates.forEach((from, i) => {
		const small = from.getAttribute('style') ?? '';
		const to = head[i] as HTMLTableRowElement;
		to.style.height = `${px(from, 'height')}px`;
		for (const c of [...from.cells]) {
			c.style.cssText += small;
			if (i === dates.length - 1) c.rowSpan = head.length - i;
			if (i === 0) cell.before(c);
			else to.append(c);
		}
	});
	ownRows(calendar)
		.filter((r) => !dates.includes(r))
		.forEach((from, i) => put(i, [...from.cells]));
	cell.remove();
}

function cutChart(
	cell: HTMLTableCellElement,
	inner: HTMLElement,
	lines: readonly HTMLTableRowElement[],
	put: Put,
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
	spans.forEach((span, i) => {
		const own = doc.createElement('td');
		own.className = 'ms_cut';
		own.append(part(span.to - span.from, span.content));
		put(i, [own]);
	});
	cell.replaceChildren(part(px(dates, 'height') + RULE, dates ? [dates] : []));
}
