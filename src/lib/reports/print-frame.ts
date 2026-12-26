// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Prints a report from a frame of its own, off screen (print.ts lays it out). The frame on screen stays
 * as it is. It is as closed as that one: no scripts, only the app may open its print dialog.
 */
import { SANDBOX, savedDocument, written, type PageOptions } from './page';
import { forPaper, paperFor, paperStyle, PORTRAIT } from './print';

const STYLE = 'ms_paper';
let last: HTMLIFrameElement | null = null;

/** Lays the report out for paper in a new hidden frame and gives the frame. */
export async function paperFrame(html: string, opts: PageOptions = {}): Promise<HTMLIFrameElement> {
	const doc = savedDocument(html, opts);
	forPaper(doc);
	const rules = doc.createElement('style');
	rules.id = STYLE;
	rules.textContent = paperStyle();
	doc.head.append(rules);
	const frame = document.createElement('iframe');
	frame.setAttribute('sandbox', SANDBOX);
	frame.setAttribute('aria-hidden', 'true');
	frame.tabIndex = -1;
	frame.className = 'report-paper';
	// Laid out but not seen: `display: none` would have no sizes, and Safari prints nothing of it.
	frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;height:900px;width:${PORTRAIT}px`;
	const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
	frame.srcdoc = written(doc);
	document.body.append(frame);
	await loaded;
	const inside = frame.contentDocument;
	const style = inside?.getElementById(STYLE);
	if (!inside || !style) throw new Error('the frame for printing has no document');
	const paper = paperFor(inside.documentElement.scrollWidth);
	frame.style.width = `${paper.width}px`;
	style.textContent = paperStyle(paper);
	return frame;
}

/** Opens the print dialog on the report. The frame stays until the next one: a phone prints it later. */
export async function printReport(html: string, opts: PageOptions = {}): Promise<void> {
	const frame = await paperFrame(html, opts);
	last?.remove();
	last = frame;
	frame.contentWindow?.focus();
	frame.contentWindow?.print();
}
