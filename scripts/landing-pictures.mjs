// SPDX-License-Identifier: GPL-2.0-or-later
// Takes the landing page's pictures of the real app again (ADR-0011, amendment 2): the board, a task's
// status, the costs and the page a team member answers on, with the plan in landing-pictures.tjp, in the
// light and the dark theme. Run it when one of those screens changes, and look at what it wrote:
//
//   npm run build && npm run preview -- --port 4321 --ignore-lock &
//   node scripts/landing-pictures.mjs [--url http://localhost:4321] [--out src/assets/landing]
//
// Chromium takes them at two device pixels to one and packs them as WebP itself, so nothing is installed
// for it. CHROMIUM_PATH picks the browser, as in the golden tests.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values } = parseArgs({
	options: {
		url: { type: 'string', default: 'http://localhost:4321' },
		out: { type: 'string', default: 'src/assets/landing' },
	},
});
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLAN = readFileSync(path.join(HERE, 'landing-pictures.tjp'));
const QUALITY = 0.86;
const WIDE = { width: 1120, height: 560 };
const NARROW = { width: 380, height: 760 };
/** What a card shows of a phone's screen: this much, from the top of the part it is about. */
const CARD = { x: 10, width: 360, height: 450 };

mkdirSync(values.out, { recursive: true });
const browser = await chromium.launch({
	...(process.env['CHROMIUM_PATH'] ? { executablePath: process.env['CHROMIUM_PATH'] } : {}),
});

/** @typedef {import('playwright').Page} Page */
/** @typedef {{ x: number, y: number, width: number, height: number }} Clip */

/** Moving parts at rest. @param {Page} page */
const still = (page) =>
	page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => null)),
		),
	);

/** A picture as WebP. @param {Page} page @param {string} name @param {Clip} [clip] */
async function save(page, name, clip) {
	await page.waitForTimeout(400);
	await still(page);
	const png = await page.screenshot(clip ? { clip } : {});
	const packer = await browser.newPage();
	const webp = await packer.evaluate(
		async ([data, quality]) => {
			const img = new Image();
			img.src = `data:image/png;base64,${data}`;
			await img.decode();
			const canvas = Object.assign(document.createElement('canvas'), {
				width: img.width,
				height: img.height,
			});
			canvas.getContext('2d')?.drawImage(img, 0, 0);
			return canvas.toDataURL('image/webp', quality).split(',')[1];
		},
		/** @type {const} */ ([png.toString('base64'), QUALITY]),
	);
	await packer.close();
	const bytes = Buffer.from(webp ?? '', 'base64');
	writeFileSync(path.join(values.out, `${name}.webp`), bytes);
	console.log(`${name}.webp ${(bytes.length / 1000).toFixed(1)} kB`);
}

/** The card's part of the screen, from the top of `at`. @param {import('playwright').Locator} at */
async function from(at) {
	const box = await at.boundingBox();
	if (!box) throw new Error('landing-pictures: nothing to take a picture of');
	return { ...CARD, y: box.y };
}

/** The app with the plan open and scheduled. @param {'light' | 'dark'} theme @param {boolean} phone */
async function open(theme, phone) {
	const context = await browser.newContext({
		viewport: phone ? NARROW : WIDE,
		deviceScaleFactor: 2,
		colorScheme: theme,
		locale: 'en-US',
		timezoneId: 'UTC',
		reducedMotion: 'reduce',
		...(phone ? { isMobile: true, hasTouch: true } : {}),
	});
	context.setDefaultTimeout(30_000);
	const page = await context.newPage();
	await page.goto(`${values.url}/app?sample=ui-basic&mode=text`);
	await page.getByTestId('plan-chip').click();
	const [picker] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByTestId('plan-chooser').locator('[data-action="open-files"]').click(),
	]);
	await picker.setFiles({ name: 'sensor-hub.tjp', mimeType: 'text/plain', buffer: PLAN });
	await page
		.getByText(/^(Finishes )?Apr \d+(, 2026)?$/)
		.first()
		.waitFor({ timeout: 90_000 });
	return { page, done: () => context.close() };
}

/** @param {'light' | 'dark'} theme */
async function wide(theme) {
	const { page, done } = await open(theme, false);
	await page.getByRole('button', { name: 'Visual', exact: true }).click();
	const views = page.getByRole('radiogroup', { name: 'Views' });
	await views.getByRole('radio', { name: 'Work', exact: true }).click();
	await page.getByTestId('work-slot').getByRole('radio', { name: 'Board' }).click();
	await page.locator('[data-card]').first().waitFor();
	await save(page, `board-wide-${theme}`);
	await done();
}

/** @param {'light' | 'dark'} theme */
async function narrow(theme) {
	const { page, done } = await open(theme, true);
	await page.locator('#tab-work').tap();
	await page.getByRole('tab', { name: 'Board' }).tap();
	await page.locator('[data-card]').first().waitFor();
	await page.locator('[data-card="firmware.radio"]').evaluate((card) => {
		card.scrollIntoView({ block: 'nearest', inline: 'center' });
	});
	await save(page, `board-${theme}`, await from(page.getByTestId('work-slot')));

	await page.getByTestId('updates-open').tap();
	const mail = page.getByTestId('updates-people').locator('[data-person="ben"] a').first();
	const href = (await mail.getAttribute('href')) ?? '';
	const body = new URL(href).searchParams.get('body') ?? '';
	const link = /https?:\/\/\S+/.exec(body)?.[0] ?? '';
	await page.keyboard.press('Escape');

	await page.getByTestId('plan-chip').tap();
	await page.getByTestId('plan-chooser').locator('[data-action="costs"]').tap();
	await page.getByText('At completion').first().waitFor();
	await save(page, `costs-${theme}`, await from(page.getByTestId('costs-view')));

	// The sheet opens over half of the screen: a taller one leaves room for the note.
	await page.setViewportSize({ ...NARROW, height: 1300 });
	await page.locator('#tab-gantt').tap();
	const row = page.locator('[role="row"][data-key="task:firmware.radio"]').first();
	await row.tap();
	await row.press('Enter');
	const sheet = page.getByRole('dialog', { name: 'Task details' });
	await sheet.locator('[data-detail="status"] > summary').tap();
	await sheet.getByTestId('status').waitFor();
	await still(page);
	await sheet.locator('[data-detail="status"]').evaluate((el) => {
		el.scrollIntoView({ block: 'start' });
	});
	await save(page, `status-${theme}`, await from(sheet));

	await page.setViewportSize(NARROW);
	await page.goto(link);
	await page.getByRole('listitem').first().waitFor();
	await save(page, `update-${theme}`, { ...CARD, x: 0, y: 0, width: 380, height: 475 });
	await done();
}

// Two at a time: each runs the scheduling engine.
await Promise.all([wide('light'), narrow('light')]);
await Promise.all([wide('dark'), narrow('dark')]);
await browser.close();
