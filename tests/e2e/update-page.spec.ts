// SPDX-License-Identifier: GPL-2.0-or-later
// The page a person answers on (phase-5.md release 4a, T24; ADR-0024), on desktop, Pixel 7 and iPhone 14:
// - the tasks of the link, answered in one press or with every question, come back as a reply that says
//   exactly that, in a mail draft and as text;
// - nothing of the link is in any request, neither the engine nor the app is fetched, and the page goes on
//   without a connection once it is open;
// - what was answered is still there after a reload, and gone from the page with "Take back";
// - an answer that cannot be sent is shown, and nothing is sent until it is right;
// - a link that is cut, another kind or missing says so;
// - axe in light and dark, and no sideways scrolling at 320 px.
import AxeBuilder from '@axe-core/playwright';
import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { updatePageStrings as U } from '../../src/lib/strings-update-page';
import { refOf } from '../../src/lib/updates/bytes';
import { encodeAsk, encodeReply, linkOf, readReply } from '../../src/lib/updates/codec';
import { dayFrom } from '../../src/lib/updates/form';
import type { Ask, AskTask } from '../../src/lib/updates/types';
import { expect, test } from './lib/fixtures';

/** The page's own code with the framework (30,900 bytes gzip on 2026-12-23): it opens on a phone, from a mail. */
const PAGE_JS_CAP = 36_000;

const day = (text: string) => dayFrom(text)!;
const task = (id: string, to: Partial<AskTask>): AskTask => ({
	ref: refOf(id),
	name: id,
	group: '',
	start: day('2026-03-10'),
	end: day('2026-03-20'),
	complete: null,
	expected: 50,
	effort: { amount: 10, unit: 'd' },
	milestone: false,
	...to,
});
const ASK: Ask = {
	round: 7,
	person: refOf('ana'),
	day: day('2026-03-16'),
	planName: 'Harbour works',
	personName: 'Ana',
	replyTo: 'sam@example.com',
	tasks: [
		task('findings', {
			name: 'Findings',
			group: 'Discovery',
			end: day('2026-03-11'),
			expected: 100,
		}),
		task('web', { name: 'Web <b>app</b>', complete: 30, expected: 45 }),
		task('docs', { name: 'Docs', effort: null }),
		task('live', {
			name: 'Go live',
			start: day('2026-03-16'),
			end: day('2026-03-16'),
			milestone: true,
			effort: null,
		}),
		task('train', {
			name: 'Training',
			start: day('2026-03-24'),
			end: day('2026-03-27'),
			expected: 0,
		}),
	],
};

async function open(page: Page, hash?: string): Promise<void> {
	// The same address again would not load the page anew.
	await page.goto('about:blank');
	await page.goto(
		`update/${hash ?? `#${linkOf('ask', '', await encodeAsk(ASK)).replace('#', '')}`}`,
	);
	await expect(page.locator('h1')).toBeVisible();
}
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
const press = (page: Page, task: string, what: string) =>
	card(page, task)
		.getByRole('button', { name: new RegExp(`^${what}`) })
		.click();
/** The reply that the mail draft holds. */
async function sent(page: Page) {
	await page.getByRole('button', { name: U.send, exact: true }).click();
	const mail = page.getByRole('link', { name: U.mailTo(ASK.replyTo) });
	await expect(mail).toBeInViewport({ ratio: 1 });
	const href = (await mail.getAttribute('href'))!;
	expect(href).toMatch(/^mailto:sam@example\.com\?subject=[^&]+&body=[^&]+$/);
	const body = decodeURIComponent(href.split('&body=')[1]!);
	expect(body).toContain('/app/#');
	const reply = await readReply(body);
	if (!reply.ok) throw new Error(reply.problem);
	return reply.value;
}

test('answers in one press and in full, sent back without any request', async ({
	page,
	context,
	browserName,
}) => {
	const asked: string[] = [];
	let js = 0;
	page.on('request', (r) => asked.push(r.url()));
	page.on('response', async (r) => {
		if (browserName !== 'webkit' && r.url().endsWith('.js')) js += gzipSync(await r.body()).length;
	});
	await open(page);
	await expect(page.locator('h1')).toHaveText(U.heading('Ana'));
	// A name is text, whatever is in it.
	await expect(card(page, 'Web <b>app</b>')).toBeVisible();
	await page.waitForLoadState('networkidle');
	// WebKit gives no bodies here in time; the code is the same.
	if (browserName !== 'webkit') {
		expect(js).toBeGreaterThan(5000);
		expect(js).toBeLessThan(PAGE_JS_CAP);
	}

	// Playwright cannot take WebKit offline without failing the page's own next navigation; none follows.
	if (browserName !== 'webkit') await context.setOffline(true);
	const loaded = asked.length;
	await expect(page.getByRole('button', { name: U.send, exact: true })).toBeDisabled();
	await press(page, 'Findings', U.done);
	await expect(card(page, 'Findings')).toContainText('100%');
	await press(page, 'Go live', U.done);
	await press(page, 'Web <b>app</b>', U.other);
	const web = card(page, 'Web <b>app</b>');
	await web.getByRole('slider', { name: U.progress }).fill('40');
	await expect(web.getByText('6 days by the plan', { exact: false })).toBeVisible();
	await web.getByLabel(U.left, { exact: true }).fill('8,5');
	await web.getByRole('radio', { name: U.statusOf['at-risk'] }).check();
	await web.getByLabel(U.note, { exact: true }).fill('The library is late.');
	await web.getByText(U.days, { exact: true }).click();
	await web.getByLabel(U.from, { exact: true }).fill('2026-03-10');
	await web.getByLabel(U.to, { exact: true }).fill('2026-03-12');
	await web.getByRole('button', { name: U.close }).click();
	await expect(web).toContainText(U.statusOf['at-risk']);
	await press(page, 'Docs', U.other);
	await card(page, 'Docs').getByLabel(U.end, { exact: true }).fill('2026-03-25');
	await page.getByLabel(U.anything).fill('Away on Friday.');
	await expect(page.getByText(U.count(4, 5))).toBeVisible();

	const reply = await sent(page);
	expect(reply).toMatchObject({ round: 7, person: ASK.person, note: 'Away on Friday.' });
	const by = (id: string) => reply.answers.find((a) => a.ref === refOf(id));
	expect(by('findings')).toMatchObject({ complete: 100, status: 'on-track', was: null });
	expect(by('live')).toMatchObject({ complete: 100 });
	expect(by('web')).toEqual({
		ref: refOf('web'),
		was: 30,
		complete: 40,
		left: { amount: 8.5, unit: 'd' },
		end: null,
		status: 'at-risk',
		note: 'The library is late.',
		days: [[day('2026-03-10'), day('2026-03-12')]],
	});
	expect(by('docs')).toMatchObject({ end: day('2026-03-25') });
	expect(by('train')).toBeUndefined();

	// Nothing was asked for since the page opened, and nothing before it had the link or the engine.
	expect(asked.length).toBe(loaded);
	for (const url of asked) {
		expect(url).not.toContain('#');
		expect(url).not.toMatch(/engine|wasm|App\.|editor/);
	}
});

test('answers are there after a reload, and can be taken back', async ({ page }) => {
	await open(page);
	await press(page, 'Findings', U.done);
	await press(page, 'Training', U.started);
	await card(page, 'Training').getByRole('button', { name: U.close }).click();
	await page.reload();
	await expect(card(page, 'Findings')).toContainText('100%');
	await expect(page.getByText(U.count(2, 5))).toBeVisible();
	await press(page, 'Findings', U.change);
	await card(page, 'Findings').getByRole('button', { name: U.clear }).click();
	await expect(page.getByText(U.count(1, 5))).toBeVisible();
	await expect(card(page, 'Findings').getByRole('button', { name: /^Done/ })).toBeFocused();
	const reply = await sent(page);
	expect(reply.answers.map((a) => a.ref)).toEqual([refOf('train')]);
});

test('an answer that is not right yet is shown instead of sent', async ({ page }) => {
	await open(page);
	await press(page, 'Web <b>app</b>', U.other);
	const web = card(page, 'Web <b>app</b>');
	const left = web.getByLabel(U.left, { exact: true });
	await left.fill('a lot');
	// Nothing says so while it is typed, nor when the card closes.
	await expect(web.getByText(U.leftProblem)).toHaveCount(0);
	await web.getByRole('button', { name: U.close }).click();
	await page.getByRole('button', { name: U.send, exact: true }).click();
	await expect(web.getByText(U.leftProblem)).toBeVisible();
	await expect(left).toBeFocused();
	await expect(page.getByRole('heading', { name: U.how })).toHaveCount(0);
	await left.fill('5');
	expect((await sent(page)).answers[0]?.left).toEqual({ amount: 5, unit: 'd' });
});

test('a link that is cut, another kind or missing says so', async ({ page }) => {
	const good = linkOf('ask', '', await encodeAsk(ASK));
	const problem = page.getByTestId('update-problem');
	await open(page, good.slice(0, -9));
	await expect(problem).toHaveText(U.problem.damaged);
	const reply = await encodeReply({ round: 7, person: 1, at: 1, note: '', answers: [] });
	await open(page, linkOf('reply', '', reply));
	await expect(problem).toHaveText(U.problem['other-kind']);
	// A hash alone changes without a load.
	await page.evaluate((h) => (location.hash = h), good);
	await expect(page.locator('h1')).toHaveText(U.heading('Ana'));
	await page.goto('update/');
	await expect(problem).toHaveText(U.problem.none);
});

test('axe in light and dark, and it fits 320 px', async ({ page }, info) => {
	const dir = process.env['DETAIL_SHOTS'];
	for (const scheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme: scheme });
		await open(page);
		if (scheme === 'light') await press(page, 'Findings', U.done);
		if (dir) await page.screenshot({ path: `${dir}/update-${scheme}-${info.project.name}.png` });
		await press(page, 'Web <b>app</b>', scheme === 'light' ? U.other : U.change);
		await card(page, 'Web <b>app</b>').getByText(U.days, { exact: true }).click();
		if (dir)
			await page.screenshot({ path: `${dir}/update-open-${scheme}-${info.project.name}.png` });
		await page.getByRole('button', { name: U.send, exact: true }).click();
		await expect(page.getByRole('heading', { name: U.how })).toBeInViewport();
		if (dir)
			await page.screenshot({ path: `${dir}/update-send-${scheme}-${info.project.name}.png` });
		const r = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
	}
	const size = page.viewportSize()!;
	await page.setViewportSize({ width: 320, height: size.height });
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
	).toBeLessThanOrEqual(0);
});
