// SPDX-License-Identifier: GPL-2.0-or-later
// Polish 20: no item of the Gantt's toolbar is cut off. At 1440 px with the details docked the chart
// is 1096 px wide, and the band had no room for the chips, the selected task's line and the legend
// together: the line was squeezed to an "F" (its note, "Float ...") and the legend to "Status da...".
// For every layout this measures the real toolbar (a small plan with people, so the Assign picker and
// the filter are there too), with nothing selected, with a task selected and its details open, and
// with the details closed again:
// - every control of the chips row and every visible legend line is inside the toolbar's box (its
//   right edge too), and the row does not scroll;
// - the selected task's line is whole: its estimate note is inside the pill, and the pill (in the
//   band, or floating over the chart's foot) is inside the chart, with room for at least a word of the
//   task's own text.
// Desktop widths: 1024, 1280, 1440, 1600 and 1920; the tablet is the desktop project at 820 x 1180;
// the phones are the Pixel 7 and iPhone 14 projects. With SCREENSHOTS=1 it writes
// docs/phases/screenshots/phase-4/polish20-gantt-toolbar-*.png.
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { REPO } from '../golden/corpus';
import { READY_TIMEOUT_MS, deviceName } from './lib/gantt-rig';
import { pictureReady, settledValue } from './lib/settle';

const DIR = path.join(REPO, 'docs', 'phases', 'screenshots', 'phase-4');
const SHOOT = !!process.env['SCREENSHOTS'];

/** The toolbar's state, in the page: what is cut off, and where every item is (for settling). */
interface Fit {
	problems: string[];
	rects: string;
}

/** Self-contained: it runs in the page (settledValue serialises it). */
function measureToolbar(): Fit {
	const chips = document.querySelector<HTMLElement>('[data-toolbar="gantt"]');
	const gantt = document.querySelector<HTMLElement>('[data-testid="gantt"]');
	if (!chips || !gantt || !chips.parentElement) return { problems: ['no toolbar'], rects: '-' };
	const bar = chips.parentElement;
	// A phone has no band: its chips are the row.
	const contents = getComputedStyle(bar).display === 'contents';
	const box = (contents ? chips : bar).getBoundingClientRect();
	const chart = gantt.getBoundingClientRect();
	const problems: string[] = [];
	const rects: string[] = [];
	const visible = (el: Element): boolean => {
		const r = el.getBoundingClientRect();
		return r.width > 0 && r.height > 0 && !el.classList.contains('sr-only');
	};
	const name = (el: Element): string =>
		(el.getAttribute('data-testid') ??
			el.getAttribute('aria-label') ??
			(el.textContent ?? '').trim().slice(0, 20)) ||
		el.className.toString();
	const inside = (el: Element, within: DOMRect, what: string): void => {
		const r = el.getBoundingClientRect();
		rects.push(
			`${what}:${name(el)}:${r.left.toFixed(1)},${r.right.toFixed(1)},${r.width.toFixed(1)}`,
		);
		if (r.right > within.right + 1)
			problems.push(
				`${what} "${name(el)}" ends ${r.right.toFixed(0)} > ${within.right.toFixed(0)}`,
			);
		if (r.left < within.left - 1)
			problems.push(
				`${what} "${name(el)}" starts ${r.left.toFixed(0)} < ${within.left.toFixed(0)}`,
			);
		if (r.right > window.innerWidth + 1) problems.push(`${what} "${name(el)}" is off the screen`);
	};
	for (const c of chips.children) if (visible(c)) inside(c, box, 'control');
	// Every control on one line: a chip in a wrapper (a menu, the people picker, the filter) is
	// centred as a bare one is (they were 5 px apart on a desktop, 2026-12-17).
	const mids = [...chips.querySelectorAll('button, select')].filter(visible).map((e) => {
		const r = e.getBoundingClientRect();
		return { what: name(e), mid: r.top + r.height / 2 };
	});
	if (mids.length > 1) {
		const lo = Math.min(...mids.map((m) => m.mid));
		const hi = Math.max(...mids.map((m) => m.mid));
		if (hi - lo > 1.5)
			problems.push(
				`controls not on one line: ${mids.map((m) => `${m.what} ${m.mid.toFixed(1)}`).join(', ')}`,
			);
	}
	// One row, not a band as tall as the chart (a phone, 2026-12-23).
	if (box.height > 72) problems.push(`the row of tools is ${box.height.toFixed(0)} px tall`);
	if (chips.scrollWidth > chips.clientWidth + 1) problems.push('the chips row scrolls');
	if (!contents && bar.scrollWidth > bar.clientWidth + 1) problems.push('the band scrolls');
	const legend = bar.querySelector<HTMLElement>('.legend');
	if (legend && visible(legend)) {
		inside(legend, box, 'legend');
		for (const li of legend.querySelectorAll('li')) if (visible(li)) inside(li, box, 'legend line');
	}
	// The task line that shows: in the band, or floating over the chart's foot.
	const pill = bar.querySelector<HTMLElement>('p.task:not(.sr-only)');
	if (pill) {
		const floating = getComputedStyle(pill).position === 'absolute';
		inside(pill, floating ? chart : box, floating ? 'floating line' : 'line');
		const pr = pill.getBoundingClientRect();
		const note = pill.querySelector<HTMLElement>('.note');
		if (note && note.getBoundingClientRect().right > pr.right + 1)
			problems.push("the line's note is cut");
		const text = pill.querySelector<HTMLElement>('.text');
		if (text && text.getBoundingClientRect().width < 60)
			problems.push(`the line's text is ${text.getBoundingClientRect().width.toFixed(0)} px`);
	}
	return { problems, rects: rects.join('|') };
}

async function open(page: Page): Promise<void> {
	await page.goto('/app?sample=ui-people&mode=visual&hooks=edits,gantt');
	await expect(page.getByTestId('engine-status')).toHaveText('Engine: Ready', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(page.getByRole('group', { name: 'Plan status' })).toContainText('Scheduled', {
		timeout: READY_TIMEOUT_MS,
	});
	await expect(page.getByTestId('gantt-overlay')).toBeVisible();
}

/** The toolbar, once it holds still. */
const fit = (page: Page): Promise<Fit> => settledValue(page, measureToolbar, 4);

async function expectFits(page: Page, what: string): Promise<void> {
	const f = await fit(page);
	expect(f.problems, `${what}: nothing cut off (${f.rects})`).toEqual([]);
}

const nameCell = (page: Page) =>
	page.locator('[role="treegrid"] [role="row"][data-key] [data-col="name"] .label');

/** Selects a task as a click or a tap does (on a phone the first tap selects; the sheet needs a second). */
async function selectTask(page: Page, info: TestInfo): Promise<void> {
	const label = nameCell(page).nth(2);
	if (info.project.name === 'desktop') await label.click();
	else await label.tap();
	await expect(page.locator('p.task[role="status"]:not(.sr-only)')).toBeVisible();
}

async function shoot(page: Page, what: string, dark = false): Promise<void> {
	if (!SHOOT) return;
	for (const scheme of dark ? (['light', 'dark'] as const) : (['light'] as const)) {
		await page.emulateMedia({ colorScheme: scheme });
		await pictureReady(page);
		await expectFits(page, `${what} ${scheme}`);
		await page.screenshot({
			path: path.join(DIR, `polish20-gantt-toolbar-${what}-${scheme}.png`),
		});
	}
	await page.emulateMedia({ colorScheme: 'light' });
}

test.describe('the Gantt toolbar is not cut off (polish 20)', () => {
	test.setTimeout(READY_TIMEOUT_MS * 2);

	test('desktop widths, with a task selected and its details docked', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop', 'the desktop project');
		await page.setViewportSize({ width: 1440, height: 860 });
		await open(page);
		const widths = [1920, 1600, 1440, 1280, 1024];
		for (const w of widths) {
			await page.setViewportSize({ width: w, height: 860 });
			await expectFits(page, `${w} px, nothing selected`);
		}
		await page.setViewportSize({ width: 1440, height: 860 });
		await selectTask(page, info);
		await expect(page.getByRole('complementary', { name: 'Details' })).toBeVisible();
		await expectFits(page, '1440 px, task selected, details open');
		await shoot(page, 'desktop-inspector', true);
		// The 1440 px view is first: a narrower window makes the details a drawer (not docked).
		for (const w of widths) {
			await page.setViewportSize({ width: w, height: 860 });
			await expectFits(page, `${w} px, task selected`);
		}
	});

	test('desktop with the details closed again', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop', 'the desktop project');
		await page.setViewportSize({ width: 1440, height: 860 });
		await open(page);
		await selectTask(page, info);
		// The panel goes; the task stays selected and its line still shows.
		await page.getByRole('button', { name: 'Hide details' }).click();
		await expect(page.getByTestId('inspector')).toHaveCount(0);
		await expectFits(page, '1440 px, task selected, details closed');
		await shoot(page, 'desktop', true);
		for (const w of [1920, 1280]) {
			await page.setViewportSize({ width: w, height: 860 });
			await expectFits(page, `${w} px, task selected, details closed`);
		}
	});

	test('the legend holds still as the pointer crosses bars with nothing selected (review)', async ({
		page,
	}, info) => {
		test.skip(info.project.name !== 'desktop', 'the desktop project');
		// A chart of 1300 to 1599 px, where the selected task's line takes the legend's room.
		await page.setViewportSize({ width: 1780, height: 860 });
		await open(page);
		const legend = page.locator('.legend').first();
		await expect(legend).toBeVisible();
		const row = await nameCell(page).nth(1).boundingBox();
		const chart = await page.getByTestId('gantt-overlay').boundingBox();
		if (!row || !chart) throw new Error('no row or chart');
		const y = row.y + row.height / 2;
		let hovered = false;
		for (let x = chart.x + 10; x < chart.x + 400; x += 20) {
			await page.mouse.move(x, y);
			if (await page.locator('p.task.hover').isVisible()) hovered = true;
			await expect(legend).toBeVisible();
		}
		expect(hovered, 'the sweep crossed a bar').toBe(true);
		await expectFits(page, '1780 px, a bar hovered, nothing selected');
	});

	test('a tablet', async ({ page }, info) => {
		test.skip(info.project.name !== 'desktop', 'the tablet is the desktop project at 820 px');
		await page.setViewportSize({ width: 820, height: 1180 });
		await open(page);
		await expectFits(page, 'tablet, nothing selected');
		await selectTask(page, info);
		await expectFits(page, 'tablet, task selected');
		await shoot(page, 'tablet');
	});

	test('a phone', async ({ page }, info) => {
		test.skip(info.project.name === 'desktop', 'the phone projects');
		await open(page);
		await expectFits(page, `${deviceName(info)}, nothing selected`);
		await selectTask(page, info);
		await expectFits(page, `${deviceName(info)}, task selected`);
		await shoot(page, deviceName(info));
	});
});
