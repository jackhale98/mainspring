// SPDX-License-Identifier: GPL-2.0-or-later
// Reports, calendar and print (ADR-0031; phase-5.md release 12) on the desktop, the Pixel 7 and the iPhone 14:
// the plan's own reports and the ready-made ones, a link from one to another, a plan that tries to run scripts,
// paper, the files, "Add to plan" and its Undo, a changed and a broken plan, Cancel, axe in both themes, and by
// keyboard. That reports equal native TaskJuggler's is checked in tests/engine/reports.native.test.ts. With
// DETAIL_SHOTS=<folder> it writes the pictures.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import {
	expect,
	test,
	type FrameLocator,
	type Locator,
	type Page,
	type TestInfo,
} from '@playwright/test';
import type { ScheduleResult } from '../../src/engine/protocol';
import { reportsStrings as S } from '../../src/lib/strings-reports';
import { bytesOf, withoutShare } from './lib/export-rig';
import { openWithHooks } from './lib/folder-rig';
import { READY_TIMEOUT_MS, phone, press, show, text, typeInto } from './lib/new-file-rig';
import { chip, chooserPanel, openChooser, pressFileButton } from './lib/plan-chooser';

/** A sheet's head is a `header` in a modal dialog, over the page's own. */
const SHEET = ['landmark-no-duplicate-banner'];

const PLAN = `project p "Garden" 2026-01-05 +2m {
  timezone "Europe/Berlin"
  now 2026-01-20
}
flags wood
resource ann "Ann"
resource bob "Bob"
task site "Site" {
  task clear "Clear the ground" {
    effort 8d
    allocate ann
    complete 100
    journalentry 2026-01-14 "Ground is clear" { alert green }
  }
  task beds "Build the beds" {
    depends !clear
    effort 10d
    allocate bob
    flags wood
    journalentry 2026-01-19 "Wood is late" { alert yellow }
  }
}
task open "Opening day" {
  depends !site
  milestone
}
textreport "Overview" {
  formats html
  header '== Garden =='
  center '[[Wood]] <html><img src=x onerror="document.title=\\'ran\\'"><script>document.title="ran"</script>
    <form name="head"></form><div><template shadowrootmode="open"><img src=x onerror="document.title=\\'ran\\'"></template></div></html>'
  rawhtmlhead '<script>parent.document.title = "ran"; document.title = "ran"</script>'
}
taskreport "Wood" {
  formats html, csv
  title "Wooden parts"
  columns name, start, end, chart
  hidetask ~wood
}
export "Snapshot" {
  definitions *
}
`;

const view = (page: Page): Locator => page.getByTestId('reports-view');
/** In the list: a ready-made one by its id, one of the plan's own by its name (the engine makes up its id). */
const row = (page: Page, which: string): Locator =>
	/^mainspring_|^calendar$/.test(which)
		? view(page).locator(`[data-report="${which}"]`)
		: view(page)
				.locator('[data-report]:not([data-report^="mainspring_"])')
				.filter({ has: page.getByText(which, { exact: true }) });
const report = (page: Page): FrameLocator => page.frameLocator('[data-testid="report-frame"]');
const named = (page: Page, name: string): Locator =>
	view(page).getByRole('button', { name, exact: true });
const READY = (kind: string): string => `mainspring_${kind}`;

const result = (page: Page): Promise<ScheduleResult | null> =>
	page.evaluate(() =>
		(
			window as unknown as { __mainspringEdits: { result(): ScheduleResult | null } }
		).__mainspringEdits.result(),
	);

async function still(page: Page): Promise<void> {
	// Two frames first: a change of theme starts its colour transitions only then.
	await page.evaluate(
		() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
	);
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => null)),
		),
	);
}

/** The picture, and axe on the view, in both themes. The report's page itself is TaskJuggler's. */
async function both(page: Page, info: TestInfo, name: string): Promise<void> {
	const dir = process.env['DETAIL_SHOTS'];
	for (const colorScheme of ['light', 'dark'] as const) {
		await page.emulateMedia({ colorScheme });
		await still(page);
		if (dir)
			await page.screenshot({
				path: `${dir}/reports-${name}-${colorScheme}-${info.project.name}.png`,
			});
		const r = await new AxeBuilder({ page })
			.include('[data-testid="reports-view"]')
			.exclude('[data-testid="report-frame"]')
			.disableRules(SHEET)
			.analyze();
		expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual(
			[],
		);
	}
	await page.emulateMedia({ colorScheme: 'light' });
}

/** Opens a plan from a file, beside the one that is open. */
async function pick(page: Page, plan: string): Promise<void> {
	const [chooser] = await Promise.all([
		page.waitForEvent('filechooser'),
		pressFileButton(page, 'open-files'),
	]);
	await chooser.setFiles({ name: 'plan.tjp', mimeType: 'text/plain', buffer: Buffer.from(plan) });
	await expect.poll(() => text(page, 'plan.tjp'), { timeout: READY_TIMEOUT_MS }).toBe(plan);
}

/** The plan above (or `plan`), open and scheduled, in Text. */
async function open(page: Page, plan = PLAN): Promise<void> {
	await withoutShare(page);
	await openWithHooks(page, 'ui-basic', 'files,edits');
	await pick(page, plan);
	await expect
		.poll(async () => (await result(page))?.tasks.some((t) => t.id === 'open') ?? false, {
			timeout: READY_TIMEOUT_MS,
		})
		.toBe(true);
}

/** Left bar on a desktop, the plan's menu on a phone. */
async function openView(page: Page, info: TestInfo): Promise<void> {
	if (phone(info)) {
		await openChooser(page);
		await press(info, chooserPanel(page).locator('[data-action="reports"]'));
	} else {
		// With the whole width: in Split a window of this size shows the list or the report, as a phone does.
		await show(page, info, 'gantt');
		await press(info, page.locator('[data-choice="reports"]'));
	}
	await expect(view(page)).toBeVisible({ timeout: READY_TIMEOUT_MS });
}

/** From the list or from another report, on a phone through Back. */
async function openReport(page: Page, info: TestInfo, id: string): Promise<void> {
	// From the list itself Back leads out of the view, also while the list is still filling.
	const list = view(page).getByRole('heading', { name: S.title, exact: true });
	if (phone(info) && !(await list.isVisible())) await press(info, page.getByTestId('reports-back'));
	await press(info, row(page, id));
}

/** One of a report's actions: a button on a desktop, an entry of its menu on a phone. */
async function action(page: Page, info: TestInfo, name: string, menuName = name): Promise<void> {
	if (!phone(info)) return press(info, named(page, name));
	await press(info, named(page, S.more));
	await press(info, page.getByRole('menuitem', { name: menuName }));
}

async function saved(
	page: Page,
	act: () => Promise<void>,
): Promise<{ name: string; text: string }> {
	const [file] = await Promise.all([page.waitForEvent('download'), act()]);
	return { name: file.suggestedFilename(), text: (await bytesOf(file)).toString('utf8') };
}

test.describe('reports', () => {
	test.describe.configure({ timeout: Number(process.env['RT'] ?? 150_000) });

	test('shows the plan’s own reports and ready-made ones, and runs nothing of the plan’s', async ({
		page,
	}, info) => {
		await open(page);
		const before = await result(page);
		const title = await page.title();
		await openView(page, info);

		// The export is no page, but a report; the ready-made ones have no Costs: the plan has none.
		await expect(row(page, 'Overview')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		const names = await view(page).locator('[data-report] .name').allTextContents();
		expect(names).toEqual([
			'Overview',
			'Wooden parts',
			'Snapshot',
			S.name.status,
			S.name.tasks,
			S.name.gantt,
			S.name.milestones,
			S.name.people,
			S.calendar.title,
		]);
		if (phone(info)) await both(page, info, 'list');

		await openReport(page, info, READY('status'));
		const page1 = report(page);
		await expect(page1.getByText('Wood is late')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await both(page, info, 'status');
		if (phone(info)) {
			await press(info, page.getByTestId('reports-back'));
			await expect(row(page, READY('status'))).toBeFocused();
		}
		await openReport(page, info, READY('gantt'));
		await expect(page1.getByText('Opening day')).toBeVisible({ timeout: 30_000 });
		await both(page, info, 'gantt');

		await openReport(page, info, 'Overview');
		await expect(page1.getByRole('heading', { name: 'Garden' })).toBeVisible({ timeout: 30_000 });
		expect(await page1.locator('script, [onerror]').count()).toBe(0);
		// A link to another of the plan's reports opens it, with its own name above.
		await press(info, page1.getByRole('link', { name: 'Wood' }));
		await expect(view(page).getByRole('heading', { name: 'Wooden parts' })).toBeVisible();
		await expect(page1.getByText('Build the beds')).toBeVisible({ timeout: 30_000 });
		await expect(page1.getByText('Clear the ground')).toHaveCount(0);
		await both(page, info, 'own');

		await openReport(page, info, 'Snapshot');
		await expect(view(page).getByText(S.fileOnly(S.formats.tjp))).toBeVisible();

		expect(await page.title()).toBe(title);
		expect(await text(page, 'plan.tjp')).toBe(PLAN);
		expect((await result(page))?.tasks).toEqual(before?.tasks);
	});

	test('downloads one page that opens by itself, the table, and the plan’s export', async ({
		page,
	}, info) => {
		await open(page);
		await openView(page, info);
		await expect(row(page, 'Overview')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await openReport(page, info, 'Overview');
		await expect(report(page).getByRole('heading', { name: 'Garden' })).toBeVisible({
			timeout: 30_000,
		});
		const one = await saved(page, () =>
			action(page, info, S.download, S.downloadAs(S.formats.html)),
		);
		expect(one.name).toMatch(/^Garden.*Overview\.html$/);
		expect(one.text).not.toMatch(/<script|onerror|ran"/);
		const path = info.outputPath('saved.html');
		fs.writeFileSync(path, one.text);
		if (info.project.name !== 'pixel-7') {
			// From the disk, with no connection: whole, and nothing in it runs or loads. Safari's engine takes
			// more for a page's own head, and opens a template as a part of the page.
			const other = await page.context().newPage();
			const asked: string[] = [];
			other.on('request', (r) => asked.push(r.url()));
			await other.goto(pathToFileURL(path).href);
			await expect(other.getByRole('heading', { name: 'Garden' })).toBeVisible();
			expect(await other.title()).not.toBe('ran');
			expect(asked).toHaveLength(1);
			await other.close();
		}

		await openReport(page, info, 'Wooden parts');
		await expect(report(page).getByText('Build the beds')).toBeVisible({ timeout: 30_000 });
		const csv = await saved(page, async () => {
			await press(info, named(page, phone(info) ? S.more : S.download));
			const label = phone(info) ? S.downloadAs(S.formats.csv) : S.formats.csv;
			await press(info, page.getByRole('menuitem', { name: label }));
		});
		expect(csv.name).toMatch(/Wooden[ _]parts\.csv$/);
		expect(csv.text).toMatch(/^\ufeff"Name";"Start";"End"/);
		expect(csv.text).toContain('Build the beds');

		await openReport(page, info, 'Snapshot');
		const plan = await saved(page, () =>
			action(page, info, S.download, S.downloadAs(S.formats.tjp)),
		);
		expect(plan.name).toMatch(/Snapshot\.tjp$/);
		expect(plan.text).toContain('project p "Garden"');
	});

	test('has nothing of a plan once another one is open, also one with errors', async ({
		page,
	}, info) => {
		await open(page);
		await openView(page, info);
		// With room beside the list, the first ready-made report is there by itself.
		if (phone(info)) await openReport(page, info, READY('status'));
		await expect(report(page).getByText('Wood is late')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		// A desktop goes to the new plan's Gantt; a phone stays where it is.
		const reached = async (): Promise<void> => {
			if (phone(info)) return expect(view(page)).toBeVisible();
			await expect(view(page)).toBeHidden({ timeout: READY_TIMEOUT_MS });
			await openView(page, info);
		};

		const other = `project q "Shed" 2026-02-02 +1m\ntask open "Paint the shed" { duration 3d }
taskreport "Shed plan" { formats html columns name }\n`;
		await pick(page, other);
		await reached();
		if (phone(info)) await openReport(page, info, READY('status'));
		await expect(report(page).getByText('Paint the shed')).toBeVisible({
			timeout: READY_TIMEOUT_MS,
		});
		await expect(report(page).getByText('Clear the ground')).toHaveCount(0);
		if (phone(info)) await press(info, page.getByTestId('reports-back'));
		await expect(row(page, 'Shed plan')).toBeVisible();
		await expect(row(page, 'Overview')).toHaveCount(0);

		await pick(page, `${other}task late "Late" { depends !nobody }\n`);
		await reached();
		await expect(view(page).getByText(S.errors).first()).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await expect(row(page, 'Shed plan')).toHaveCount(0);
		await expect(page.getByTestId('report-frame')).toHaveCount(0);
	});

	test('prints a page laid out for paper: a heading on each sheet, and no row in two', async ({
		page,
	}, info) => {
		const tasks = Array.from(
			{ length: 90 },
			(_, i) =>
				`task n${i} "Plant ${i}" { start 2026-01-${12 + (i % 5)} duration ${1 + (i % 30)}d }`,
		);
		await open(page, `${PLAN}\n${tasks.join('\n')}\n`);
		await openView(page, info);
		await openReport(page, info, READY('gantt'));
		await expect(report(page).getByText('Plant 89')).toBeAttached({ timeout: READY_TIMEOUT_MS });
		await press(info, named(page, phone(info) ? S.printShort : S.print));
		const paper = page.locator('iframe.report-paper');
		await expect(paper).toBeAttached();
		const inside = page.frameLocator('iframe.report-paper');
		const table = inside.locator('table.tj_table').first();
		await expect(table.locator('thead tr')).not.toHaveCount(0);
		expect(await table.locator('tbody tr').count()).toBeGreaterThanOrEqual(95);
		expect(
			await table.evaluate((t) =>
				[...t.querySelectorAll('tbody tr')].every(
					(r) => getComputedStyle(r).breakInside === 'avoid',
				),
			),
		).toBe(true);
		// The view stays as it was.
		await expect(report(page).getByText('Plant 89')).toBeAttached();

		if (info.project.name !== 'desktop') return;
		// What the browser makes of it: only Chromium writes a PDF without its dialog.
		const html = (await paper.getAttribute('srcdoc')) ?? '';
		const style = await inside.locator('#ms_paper').evaluate((e) => e.textContent ?? '');
		const other = await page.context().newPage();
		await other.setContent(html.replace(/(<style id="ms_paper">)[^<]*/, (_, tag) => tag + style));
		const pdf = await other.pdf({ preferCSSPageSize: true, printBackground: true });
		if (process.env['DETAIL_SHOTS'])
			fs.writeFileSync(`${process.env['DETAIL_SHOTS']}/reports-paper.pdf`, pdf);
		const sheets = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0;
		expect(sheets).toBeGreaterThanOrEqual(3);
		expect(sheets).toBeLessThanOrEqual(5);
		await other.close();
	});

	test('adds a ready-made report to the plan as one step, and one Undo takes it out', async ({
		page,
	}, info) => {
		await open(page);
		await openView(page, info);
		await openReport(page, info, READY('milestones'));
		await expect(report(page).getByText('Opening day')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await action(page, info, S.add);
		await expect(page.getByTestId('toast').last()).toContainText(S.added);
		const added = await text(page, 'plan.tjp');
		expect(added.startsWith(PLAN.trimEnd())).toBe(true);
		expect(added).toContain('taskreport "Milestones" {\n  headline "Milestones"\n');
		// The list has it among the plan's own once TaskJuggler has read the plan again.
		if (phone(info)) await press(info, page.getByTestId('reports-back'));
		await expect(row(page, 'Milestones')).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await openReport(page, info, 'Milestones');
		await expect(report(page).getByText('Opening day')).toBeVisible({ timeout: 30_000 });

		await press(info, page.getByRole('button', { name: /^Undo/ }).first());
		await expect.poll(() => text(page, 'plan.tjp')).toBe(PLAN);
	});

	test('gives a calendar file with the days the app shows', async ({ page }, info) => {
		await open(page);
		await openView(page, info);
		await openReport(page, info, 'calendar');
		await expect(view(page).getByRole('status')).toHaveText(S.calendar.count(1));
		await both(page, info, 'calendar');
		const file = await saved(page, () => press(info, named(page, S.calendar.save)));
		expect(file.name).toMatch(/milestones\.ics$/);
		const { project, tasks } = (await result(page)) as ScheduleResult;
		const start =
			Date.parse(project?.start ?? '') +
			(tasks.find((t) => t.id === 'open')?.scenarios['plan']?.start ?? 0) * 60_000;
		const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' })
			.format(new Date(start))
			.replaceAll('-', '');
		expect(file.text).toContain(`DTSTART;VALUE=DATE:${day}\r\n`);
		expect(file.text).toContain('SUMMARY:Opening day\r\n');
		expect(file.text.match(/BEGIN:VEVENT/g)).toHaveLength(1);

		await press(info, view(page).getByRole('radio', { name: S.calendar.person }));
		await expect(view(page).getByRole('status')).toHaveText(S.calendar.count(1));
		await press(info, view(page).getByRole('radio', { name: S.calendar.tasks }));
		await expect(view(page).getByRole('status')).toHaveText(S.calendar.count(3));
	});

	test('can be cancelled, says when the plan has changed or has errors, and goes on after both', async ({
		page,
	}, info) => {
		await open(page);
		await openView(page, info);
		if (phone(info)) await openReport(page, info, READY('status'));
		// The first report waits for TaskJuggler to start and to read the plan.
		await expect(view(page).getByText(S.making(S.name.status))).toBeVisible();
		await press(info, named(page, S.cancel));
		await expect(named(page, S.make)).toBeVisible();
		await expect(view(page).getByText(S.making(S.name.status))).toHaveCount(0);
		await press(info, named(page, S.make));
		await expect(report(page).getByText('Wood is late')).toBeVisible({ timeout: READY_TIMEOUT_MS });

		await show(page, info, 'text');
		await typeInto(page, 'plan.tjp', 'task late "Water tank" { depends open duration 3d }\n');
		await expect
			.poll(async () => (await result(page))?.tasks.length, { timeout: READY_TIMEOUT_MS })
			.toBe(5);
		await openView(page, info);
		if (phone(info) && !(await page.getByTestId('report-frame').isVisible()))
			await openReport(page, info, READY('tasks'));
		await openReport(page, info, READY('tasks'));
		await expect(report(page).getByText('Water tank')).toBeVisible({ timeout: READY_TIMEOUT_MS });

		await show(page, info, 'text');
		await typeInto(page, 'plan.tjp', 'task broken "Broken" { depends nowhere }\n');
		await expect(page.getByTestId('toast').or(chip(page)).first()).toBeVisible();
		await openView(page, info);
		await expect(view(page).getByText(S.errors).first()).toBeVisible({ timeout: READY_TIMEOUT_MS });
		await both(page, info, 'errors');
	});

	test('opens and works by keyboard', async ({ page }, info) => {
		test.skip(phone(info), 'keys are a desktop’s');
		await open(page);
		await show(page, info, 'gantt');
		await page.keyboard.press('g');
		await page.keyboard.press('r');
		await expect(view(page)).toBeVisible();
		await row(page, READY('tasks')).focus();
		await page.keyboard.press('Enter');
		await expect(report(page).getByText('Clear the ground')).toBeVisible({
			timeout: READY_TIMEOUT_MS,
		});
		await expect(row(page, READY('tasks'))).toHaveAttribute('aria-current', 'true');
		await expect(row(page, READY('tasks'))).toBeFocused();
		await named(page, S.download).focus();
		await page.keyboard.press('Enter');
		const menu = page.getByRole('menu', { name: S.download });
		await expect(menu).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(named(page, S.download)).toBeFocused();
	});
});
