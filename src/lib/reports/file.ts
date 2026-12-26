// SPDX-License-Identifier: GPL-2.0-or-later
/** The file "Download" gives for a report: TaskJuggler's own, but for the page, made safe to open (page.ts). */
import type { ReportFile, ReportFormat, ReportInfo } from '../../engine/reports-protocol';
import { BOM } from '../export/csv';
import { savedPage, type PageOptions } from './page';

/** TaskJuggler's reports with a page, whatever formats their definition names. */
const PAGES: readonly string[] = ['taskreport', 'resourcereport', 'accountreport', 'textreport'];
export const hasPageOf = (info: Pick<ReportInfo, 'kind' | 'formats'>): boolean =>
	info.formats.includes('html') || PAGES.includes(info.kind);

const TYPES: Partial<Record<ReportFormat, string>> = {
	html: 'text/html;charset=utf-8',
	csv: 'text/csv;charset=utf-8',
	iCal: 'text/calendar;charset=utf-8',
	mspxml: 'application/xml',
};

export function reportFile(
	file: ReportFile,
	opts: PageOptions = {},
): { readonly blob: Blob; /** With its dot. */ readonly ending: string } {
	const { format, name } = file;
	// Excel reads a table as UTF-8 only with the mark in front.
	const text =
		format === 'html' ? savedPage(file.text, opts) : (format === 'csv' ? BOM : '') + file.text;
	return {
		blob: new Blob([text], { type: TYPES[format] ?? 'text/plain;charset=utf-8' }),
		ending: /\.\w+$/.exec(name)?.[0] ?? '',
	};
}
