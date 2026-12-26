// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import type { ReportFile } from '../../engine/reports-protocol';
import { hasPageOf, reportFile } from './file';

const bytes = (b: Blob): Promise<Uint8Array> =>
	new Promise((resolve) => {
		const r = new FileReader();
		r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
		r.readAsArrayBuffer(b);
	});
const words = async (b: Blob) => new TextDecoder().decode(await bytes(b));

describe('the file of a report', () => {
	it('is a page without scripts, a table Excel reads, and else what TaskJuggler wrote', async () => {
		const page = reportFile({
			name: 'Overview.html',
			format: 'html',
			text: '<!DOCTYPE html><html><head></head><body><script>evil()</script><p>Plan</p></body></html>',
		} as ReportFile);
		expect([page.ending, page.blob.type]).toEqual(['.html', 'text/html;charset=utf-8']);
		expect(await words(page.blob)).toContain('<p>Plan</p>');
		expect(await words(page.blob)).not.toMatch(/evil/);

		const table = reportFile({
			name: 'a.b.csv',
			format: 'csv',
			text: '"Id";"Größe"',
		} as ReportFile);
		expect(table.ending).toBe('.csv');
		expect([...(await bytes(table.blob)).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		const plan = reportFile({ name: 'p.tji', format: 'tjp', text: 'task a "A"' } as ReportFile);
		expect([plan.ending, await words(plan.blob)]).toEqual(['.tji', 'task a "A"']);
	});
	it('comes with a page for a report that names only a table, and none for an export', () => {
		expect(hasPageOf({ kind: 'taskreport', formats: ['csv'] })).toBe(true);
		expect(hasPageOf({ kind: 'export', formats: ['tjp'] })).toBe(false);
	});
});
