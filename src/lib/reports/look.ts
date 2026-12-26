// SPDX-License-Identifier: GPL-2.0-or-later
const COLUMN = '.tj_table_frame > tbody > tr > td > .tj_table > tbody > tr > td';

/**
 * A ready-made report on screen: its name stands above the page already. With little room it goes nearer
 * to the edges and its notes, which TaskJuggler makes 292 pixels wide, are narrower; a phone has fewer columns.
 */
export function screenLook(
	tight: { readonly notes: number; readonly hides: readonly number[] } | null = null,
): string {
	const hidden = (tight?.hides ?? []).map((n) => `${COLUMN}:nth-child(${n})`).join(', ');
	const notes = `min-width: ${tight?.notes}px !important; max-width: ${tight?.notes}px !important;`;
	return `
.tj_table_headline { display: none; }
${tight ? `.tj_page { margin: 8px; }\n.tj_table_cell_label[style*="min-width: 292px"] { ${notes} }` : ''}
${hidden === '' ? '' : `${hidden} { display: none; }`}
`;
}

/**
 * What the app adds to TaskJuggler's stylesheet (its own rules come first in the page): the system's
 * font, light rows with thin rules instead of a gray ground, and numbers one can read on the dark
 * cells. The colors keep their meaning, so the legend in the page stays right. No size changes: a
 * chart's rows are placed by the pixel.
 */
export const LOOK = `
body, p { font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
body { margin: 0; background: #fff; color: #1b2430; -webkit-text-size-adjust: 100%; }
.tj_page { margin: 16px; }
.tj_table_frame { background: #fff; margin-top: 0; }
.tj_table, .tj_table_frame .tabback { background-color: #d5dbe3; }
.tj_table_headline { background: none; text-align: left; font-size: 18px; padding: 4px 2px 8px; }
.tj_table_legend_frame, .tj_table_caption { background-color: #f4f6f9; }
.tabhead { background-color: #51606f; }
.tabline { color: #1b2430; }
.tj_table_frame .tj_table > tbody > tr:not([class]) { background-color: #fff; }
.taskcell1, .accountcell1 { background-color: #fff; }
.taskcell2, .accountcell2 { background-color: #f4f7fa; }
.resourcecell1, .costaccountcell1 { background-color: #fdf3ec; }
.resourcecell2, .costaccountcell2 { background-color: #f9ebe1; }
.revenueaccountcell1 { background-color: #e6f7e8; }
.revenueaccountcell2 { background-color: #d9f0dc; }
.offduty, .offduty1, .offduty2 { background-color: #e4e2d8; }
.free, .free1, .free2 { background-color: #d3f0d9; }
.loaded, .loaded1, .loaded2 { background-color: #f7b5ae; }
.busy, .busy1, .busy2 { background-color: #d9483b; }
tr > .busy1, tr > .busy2, tr > .caltask1, tr > .caltask2 { color: #fff; }
.caltask1, .caltask2, .taskbar { background-color: #2f5fd0; }
.calconttask1, .calconttask2 { background-color: #b9c9bd; }
.tabvline { background-color: #b9c2cc; }
.progressbar { background-color: #1d3a86; }
a { color: #1f5fb8; }
.copyright { color: #5b6673; }
.ms_flag { font-weight: bold; }
`;
