// SPDX-License-Identifier: GPL-2.0-or-later
// The Commit sheet commits what it shows (phase-4.md 11.1, 6.5; T14 part two review B1, M1, M2, L2,
// the panel's accept), on desktop, Pixel 7 and iPhone 14, against the fake GitHub:
// - a field of the Task details still being edited when Ctrl+S is pressed is applied first, and the
//   sheet lists it (not "nothing new to commit", not another file);
// - Ctrl+Z with the focus on a sheet button does not undo behind the sheet;
// - a sync that applies text while the sheet is open gives the sheet a new draft (files, check,
//   message), and an edited message is kept;
// - with errors, the errors are listed above the message, so that "Commit anyway" is pressed with
//   them in view (18.9);
// - the panel's one-tap accept hands a file with bytes that are not UTF-8 to the sheet, which asks
//   (18.11);
import { expect, test } from './lib/fixtures';
import { isTouch } from './lib/gantt-rig';
import { modKey } from './lib/keys';
import {
	DIR,
	FILES,
	REPO,
	TOKEN_A,
	TOKEN_B,
	call,
	control,
	edit,
	openPanel,
	openPlan,
	panel,
	remote,
	seed,
	sheet,
} from './lib/sync-rig';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 3 + 120_000);

const check = (page: import('@playwright/test').Page) => sheet(page).getByTestId('commit-check');
const files = (page: import('@playwright/test').Page) => sheet(page).getByTestId('commit-files');
const messageBox = (page: import('@playwright/test').Page) =>
	sheet(page).getByRole('textbox', { name: 'Commit message' });
const lastMessage = (github: import('../fakes/github/fake-github').FakeGitHub): string =>
	github.repo(REPO).commit(github.history(REPO)[0]!)?.message ?? '';

test.beforeEach(({ github }) => seed(github, [TOKEN_A, TOKEN_B]));

test('Ctrl+S with a Task details field still being edited: the sheet lists that change and commits it', async ({
	page,
	github,
}, info) => {
	test.skip(isTouch(info), 'a phone selects on a first tap and opens the details on a second');
	await openPlan(page);
	await page.getByRole('row', { name: /^X:/ }).click();
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await expect(name).toBeVisible({ timeout: 15_000 });
	await name.fill('Xylophone');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(sheet(page)).toBeVisible();
	// The rename is the only change: the sheet says so and Commit sends it.
	await expect(files(page)).toContainText('plan.tjp', { timeout: 30_000 });
	await expect(check(page)).toHaveText('The plan schedules.');
	await expect(messageBox(page)).toHaveValue(/Files: plan\.tjp/);
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	expect(remote(github)['plan.tjp']).toContain('Xylophone');
	expect(lastMessage(github)).toContain('Files: plan.tjp');
});

test('the same, after another change: both files are listed and committed', async ({
	page,
	github,
}, info) => {
	test.skip(isTouch(info), 'a phone selects on a first tap and opens the details on a second');
	await openPlan(page);
	expect(
		await call(
			page,
			'replaceText',
			'people/team.tji',
			'resource qa "QA"',
			'resource qa "QA"\nresource ux "UX"',
		),
	).toBe(true);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await page.getByRole('row', { name: /^X:/ }).click();
	const name = page.getByRole('textbox', { name: 'Name', exact: true });
	await expect(name).toBeVisible({ timeout: 15_000 });
	await name.fill('Xylophone');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(sheet(page)).toBeVisible();
	await expect(files(page)).toContainText('plan.tjp', { timeout: 30_000 });
	await expect(files(page)).toContainText('people/team.tji');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	const message = lastMessage(github);
	expect(message).toContain('plan.tjp');
	expect(message).toContain('people/team.tji');
	expect(remote(github)['plan.tjp']).toContain('Xylophone');
	expect(remote(github)['people/team.tji']).toContain('UX');
});

test('Ctrl+Z with the focus on a sheet button changes nothing behind the sheet', async ({
	page,
	github,
}) => {
	await openPlan(page);
	expect(await edit(page, { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' })).toBe(
		'applied',
	);
	expect(
		await call(
			page,
			'replaceText',
			'people/team.tji',
			'resource qa "QA"',
			'resource qa "QA"\nresource ux "UX"',
		),
	).toBe(true);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(check(page)).toHaveText('The plan schedules.');
	await sheet(page).getByRole('button', { name: 'Cancel' }).focus();
	await page.keyboard.press(`${await modKey(page)}+z`);
	// Two frames, for an undo that would have run: what it did would be in the text by then.
	await page.evaluate(
		() =>
			new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
	);
	expect((await call(page, 'texts'))['people/team.tji']).toContain('UX');
	await expect(files(page)).toContainText('people/team.tji');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	expect(remote(github)['people/team.tji']).toContain('UX');
	expect(lastMessage(github)).toContain('people/team.tji');
});

test('a sync that applies text while the sheet is open gives it a new draft; an edited message is kept', async ({
	page,
	github,
}) => {
	await openPlan(page);
	expect(await edit(page, { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' })).toBe(
		'applied',
	);
	await expect(control(page)).toHaveAttribute('data-kind', 'changes');
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(check(page)).toHaveText('The plan schedules.');
	const body = sheet(page).getByTestId('commit-body');
	const before = Number(await body.getAttribute('data-version'));
	const generated = await messageBox(page).inputValue();
	// Another device adds a task; the page hears it is online, and the clean merge is applied.
	const tasks = remote(github)['work/phase1/tasks.tji']!;
	github.commit(REPO, {
		files: {
			[`${DIR}/work/phase1/tasks.tji`]: tasks.replace(
				'allocate qa\n  }',
				'allocate qa\n  }\n  task docs "Docs" {\n    effort 9d\n    allocate qa\n  }',
			),
		},
	});
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect
		.poll(async () => (await call(page, 'texts'))['work/phase1/tasks.tji']?.includes('docs'), {
			timeout: 30_000,
		})
		.toBe(true);
	await expect
		.poll(async () => Number(await body.getAttribute('data-version')))
		.toBeGreaterThan(before);
	await expect(check(page)).toHaveText('The plan schedules.');
	// The message is the new one (the plan's finish moved), unless the person had edited it.
	await expect(messageBox(page)).not.toHaveValue(generated);
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	expect(lastMessage(github)).not.toBe(generated);
	expect(remote(github)['plan.tjp']).toContain('effort 5d');
	expect(remote(github)['work/phase1/tasks.tji']).toContain('task docs');
});

test('an edited message stays when the draft is taken again', async ({ page, github }) => {
	await openPlan(page);
	expect(await edit(page, { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' })).toBe(
		'applied',
	);
	await page.keyboard.press(`${await modKey(page)}+s`);
	await expect(check(page)).toHaveText('The plan schedules.');
	const body = sheet(page).getByTestId('commit-body');
	const before = Number(await body.getAttribute('data-version'));
	await messageBox(page).fill('Mine, kept');
	const tasks = remote(github)['work/phase1/tasks.tji']!;
	github.commit(REPO, {
		files: {
			[`${DIR}/work/phase1/tasks.tji`]: tasks.replace(
				'allocate qa\n  }',
				'allocate qa\n  }\n  task docs "Docs" {\n    effort 1d\n    allocate qa\n  }',
			),
		},
	});
	await page.evaluate(() => window.dispatchEvent(new Event('online')));
	await expect
		.poll(async () => Number(await body.getAttribute('data-version')))
		.toBeGreaterThan(before);
	await expect(messageBox(page)).toHaveValue('Mine, kept');
	await sheet(page).getByTestId('commit-button').click();
	await expect(sheet(page)).toBeHidden();
	expect(lastMessage(github)).toBe('Mine, kept');
});

test('errors are above the message, so that Commit anyway is pressed with them in view', async ({
	page,
}) => {
	await openPlan(page);
	expect(
		await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 3d\n  depends !nope'),
	).toBe(true);
	await page.keyboard.press(`${await modKey(page)}+s`);
	const errors = sheet(page).getByTestId('review-errors');
	await expect(errors).toBeVisible();
	const e = await errors.boundingBox();
	const m = await messageBox(page).boundingBox();
	expect(e!.y).toBeLessThan(m!.y);
	await expect(sheet(page).getByTestId('commit-button')).toHaveText('Commit anyway');
});

test('the panel’s one-tap accept hands a file with bytes that are not UTF-8 to the sheet, which asks', async ({
	page,
	github,
	newDevice,
}) => {
	// The plan's task file holds a byte that is not UTF-8 (18.11): it is read with a replacement.
	const bytes = Buffer.concat([
		Buffer.from('# caf'),
		Buffer.from([0xe9]),
		Buffer.from('\n'),
		Buffer.from(FILES['work/phase1/tasks.tji']),
	]);
	github.commit(REPO, { files: { [`${DIR}/work/phase1/tasks.tji`]: bytes } });
	const b = await newDevice();
	await openPlan(page, TOKEN_A);
	await openPlan(b.page, TOKEN_B);
	// A limits X's end; B makes X longer and touches the file with the odd byte: a merge with a new
	// warning, whose commit holds that file.
	expect(
		await call(
			page,
			'replaceText',
			'plan.tjp',
			'  effort 3d\n',
			'  effort 3d\n  maxend 2027-01-07\n',
		),
	).toBe(true);
	expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
	expect(await edit(b.page, { type: 'setAttr', task: 'x', attr: 'effort', value: '8d' })).toBe(
		'applied',
	);
	expect(
		await call(
			b.page,
			'replaceText',
			'work/phase1/tasks.tji',
			'task phase1',
			'# note\ntask phase1',
		),
	).toBe(true);
	await openPanel(b.page);
	await panel(b.page).getByRole('button', { name: 'Sync now' }).click();
	await expect(control(b.page)).toHaveAttribute('data-kind', 'review', { timeout: 60_000 });
	const heads = github.history(REPO).length;
	await panel(b.page).getByRole('button', { name: 'Accept the warning and commit' }).click();
	// Nothing was written, and the sheet is asking about the file.
	await expect(sheet(b.page)).toBeVisible();
	await expect(sheet(b.page).getByTestId('commit-ask')).toContainText('bytes that are not UTF-8', {
		timeout: 30_000,
	});
	expect(github.history(REPO)).toHaveLength(heads);
	// "Back" leaves the question, with the focus on Commit (L1), and nothing was sent.
	await sheet(b.page).getByRole('button', { name: 'Back' }).click();
	await expect(sheet(b.page).getByTestId('commit-button')).toBeFocused();
	await sheet(b.page).getByTestId('commit-button').click();
	await expect(sheet(b.page).getByTestId('commit-ask')).toBeVisible();
	await sheet(b.page).getByRole('button', { name: 'Commit anyway' }).click();
	await expect(sheet(b.page)).toBeHidden();
	await expect(control(b.page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
	expect(github.history(REPO)).toHaveLength(heads + 1);
});
