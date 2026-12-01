// SPDX-License-Identifier: GPL-2.0-or-later
// The conflict view of a GitHub plan (phase-4.md 8.3, 8.1, 6.4 rule 3; T16), on desktop, Pixel 7 and
// iPhone 14, one page on the fake GitHub: their side is a commit on the fake, mine are edits typed
// into the open page (lib/conflict-rig.ts). What the person picks must come out as exactly that text:
// each test applies the choices, commits the merge through the Commit sheet and compares the files
// the fake holds with a text composed from the pieces of each choice, never from the app.
// - One merge with a conflict of every kind (a text run, an attribute, a block edited on both sides,
//   a block deleted on one side, a file deleted on one side, a file added twice): all mine, all
//   theirs, and a mix with Keep both and Edit….
// - Two tasks appended at one place (Keep both is allowed): mine, theirs, both, edit.
// - Later keeps text and choices, editing goes on while a conflict waits, and Apply merges the text
//   as it is then; a merge that does not schedule is listed with Show in text and cannot be
//   committed; Download both versions; the view's focus and its accessibility in both themes.
import { unzipSync } from 'fflate';
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import type { FakeGitHub } from '../fakes/github/fake-github';
import { expect, test } from './lib/fixtures';
import {
	APPENDED,
	BASE,
	MINE,
	NOTES,
	THEIRS,
	committed,
	pushTheirs,
	seedConflict,
	task,
	typeAppended,
	typeMine,
	type Picks,
	type Which,
} from './lib/conflict-rig';
import {
	apply,
	applyToDone,
	axeView,
	choose,
	commitMerge,
	group,
	onGitHub,
	openView,
	syncToConflict,
	typeEdit,
	view,
} from './lib/conflict-view-rig';
import { REPO, TOKEN_A, call, control, kind, openPlan, sheet } from './lib/sync-rig';
import { modKey } from './lib/keys';
import { READY_TIMEOUT_MS } from './lib/text-mode';

test.setTimeout(READY_TIMEOUT_MS * 2 + 150_000);

const LABEL = { ours: 'Keep mine', theirs: 'Take theirs', both: 'Keep both' } as const;

test.beforeEach(async ({ github }) => {
	seedConflict(github);
});

/** Their commit, my typing, and a sync that finds the conflicts. */
async function conflicted(page: Page, github: FakeGitHub): Promise<string> {
	await openPlan(page, TOKEN_A);
	const sha = pushTheirs(github);
	await typeMine(page);
	await syncToConflict(page, () => call(page, 'sync'));
	return sha;
}

/** The choice for each place, as the view's controls: mine, theirs, both, or typed text. */
async function pick(page: Page, picks: Picks): Promise<void> {
	const set = async (where: ReturnType<typeof group>, w: Which): Promise<void> => {
		if (typeof w === 'object') {
			await choose(where, 'Edit…');
			await typeEdit(where, w.text);
		} else {
			await choose(where, LABEL[w]);
		}
	};
	await set(group(page, 'plan.tjp', 'text'), picks.top);
	await set(group(page, 'Alpha'), picks.alpha);
	await set(group(page, 'Beta Mine'), picks.beta);
	await set(group(page, 'Gamma'), picks.gamma);
	await set(group(page, 'Delta'), picks.delta);
	await set(group(page, 'work/more.tji', 'file'), picks.more);
	await set(group(page, 'notes.tji', 'file'), picks.notes);
}

const ALL = (w: 'ours' | 'theirs'): Picks => ({
	top: w,
	alpha: w,
	beta: w,
	gamma: w,
	delta: w,
	more: w,
	notes: w,
});

test.describe('one merge with a conflict of every kind', () => {
	test('the view says what each side did; Edit… starts from mine; Download both versions', async ({
		page,
		github,
	}) => {
		const sha = await conflicted(page, github);
		await openView(page);
		{
			await expect(view(page).getByTestId('conflict-header')).toHaveText(
				new RegExp(`^7 conflicts with GitHub: commit ${sha.slice(0, 7)} by octocat, .+`),
			);
			// One group per task, with the attribute inside it: You, GitHub, Before.
			const alpha = group(page, 'Alpha');
			await expect(alpha.getByRole('heading', { level: 3 })).toContainText('Task');
			await expect(alpha.getByTestId('conflict-mine')).toHaveText('effort 5d');
			await expect(alpha.getByTestId('conflict-theirs')).toHaveText('effort 8d');
			await expect(alpha.getByTestId('conflict-before')).toHaveText('effort 3d');
			// A block deleted on one side shows what the other changed, and says who deleted it.
			await expect(group(page, 'Gamma')).toContainText(
				'The other side deleted this, and you changed it.',
			);
			await expect(group(page, 'Gamma').getByTestId('conflict-theirs')).toHaveText('Deleted');
			await expect(group(page, 'Delta')).toContainText(
				'You deleted this, and the other side changed it.',
			);
			await expect(group(page, 'Delta').getByTestId('conflict-mine')).toHaveText('Deleted');
			// A file deleted on one side.
			await expect(group(page, 'work/more.tji', 'file')).toContainText(
				'The other side deleted this file',
			);
			// Keep both only where the merge allows it (a run of text), never for an attribute.
			await expect(
				group(page, 'plan.tjp', 'text').getByRole('radio', { name: 'Keep both' }),
			).toHaveCount(1);
			await expect(alpha.getByRole('radio', { name: 'Keep both' })).toHaveCount(0);
			await expect(group(page, 'Gamma').getByRole('radio', { name: 'Keep both' })).toHaveCount(0);
			// Each group is named by its subject, each choice is a radio group.
			await expect(alpha.getByRole('radiogroup', { name: 'effort of Alpha' })).toBeVisible();
			// Nothing is chosen, so Apply says what is left and is not available.
			await expect(view(page).getByTestId('conflict-left')).toHaveText(
				'Choose what to keep for 7 more conflicts.',
			);
			await expect(apply(page)).toHaveAttribute('aria-disabled', 'true');
			// Apply says "Apply" until every conflict has a choice, then how many (N1).
			await expect(apply(page)).toHaveText('Apply');
			await expect(group(page, 'Alpha').getByTestId('conflict-effect')).toHaveText(
				'Nothing chosen yet.',
			);
			await choose(alpha, 'Take theirs');
			await expect(alpha.getByTestId('conflict-effect')).toHaveText(
				'GitHub’s version replaces yours. Yours is left out.',
			);
			await expect(view(page).getByTestId('conflict-left')).toHaveText(
				'Choose what to keep for 6 more conflicts.',
			);
			// Nothing was applied: the text is mine, and the remote is theirs.
			expect(await call(page, 'texts')).toEqual(MINE);
		}
		{
			const g = group(page, 'plan.tjp', 'text');
			await choose(g, 'Edit…');
			await expect(g.getByLabel('Your text')).toHaveValue('# owner: Ana\n');
			await g.getByRole('button', { name: 'Start from GitHub’s' }).click();
			await expect(g.getByLabel('Your text')).toHaveValue('# owner: Raj\n');
			await g.getByRole('button', { name: 'Start from both' }).click();
			await expect(g.getByLabel('Your text')).toHaveValue('# owner: Ana\n# owner: Raj\n');
			await g.getByRole('button', { name: 'Start from mine' }).click();
			await expect(g.getByLabel('Your text')).toHaveValue('# owner: Ana\n');
			// Another choice and back: what was typed is still there.
			await typeEdit(g, '# owner: both of us');
			await choose(g, 'Keep mine');
			await choose(g, 'Edit…');
			await expect(g.getByLabel('Your text')).toHaveValue('# owner: both of us');
		}
		{
			// A phone offers its share sheet where the browser has one; the test wants the download.
			await page.evaluate(() => {
				for (const k of ['share', 'canShare']) {
					Object.defineProperty(navigator, k, { value: undefined, configurable: true });
				}
			});
			const download = page.waitForEvent('download');
			await view(page).getByTestId('conflict-download').click();
			const file = await download;
			expect(file.suggestedFilename()).toMatch(/-both-versions\.zip$/);
			const path = await file.path();
			const zip = unzipSync(new Uint8Array(fs.readFileSync(path)));
			const text = (p: string): string | undefined =>
				zip[p] === undefined ? undefined : new TextDecoder().decode(zip[p]);
			expect(Object.keys(zip).sort()).toEqual(
				[
					...Object.keys(MINE).map((p) => `yours/${p}`),
					...Object.keys({ ...BASE, ...THEIRS })
						.filter((p) => THEIRS[p] !== null)
						.map((p) => `theirs/${p}`),
				].sort(),
			);
			for (const [p, t] of Object.entries(MINE)) expect(text(`yours/${p}`)).toBe(t);
			expect(text('theirs/plan.tjp')).toBe(THEIRS['plan.tjp']);
			expect(text('theirs/notes.tji')).toBe(NOTES.theirs);
			expect(text('theirs/work/more.tji')).toBeUndefined();
			await expect(view(page).getByTestId('conflict-said')).toContainText('both-versions.zip');
			// Nothing changed: still all unresolved, still conflicted.
			await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
		}
	});

	for (const w of ['ours', 'theirs'] as const) {
		test(`${LABEL[w]} everywhere: the committed text is that side’s, nothing else`, async ({
			page,
			github,
		}) => {
			await conflicted(page, github);
			await openView(page);
			await pick(page, ALL(w));
			await expect(view(page).getByTestId('conflict-left')).toHaveCount(0);
			await expect(apply(page)).toHaveText('Apply 7 choices');
			const done = await applyToDone(page);
			await expect(done.getByTestId('conflict-done-heading')).toHaveText('The merge is applied');
			await expect(done.getByTestId('conflict-done-heading')).toBeFocused();
			// The merged text is in the plan as one text, not yet committed (26).
			expect(await call(page, 'texts')).toEqual(committedTexts(ALL(w)));
			if (w === 'theirs') {
				// Theirs everywhere is what GitHub has: there is nothing to send, and nothing is lost.
				await expect(done).toContainText('It is the same as GitHub, so there is nothing to send.');
				await expect(done.getByTestId('conflict-commit')).toHaveCount(0);
				await done.getByTestId('conflict-close').click();
				await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
				const files = onGitHub(github);
				expect(files['plan.tjp']).toBe(THEIRS['plan.tjp']);
				expect(files['notes.tji']).toBe(NOTES.theirs);
				expect(files['work/more.tji']).toBeUndefined();
				return;
			}
			await expect(done).toContainText(
				'The plan schedules. Commit the merge to send it to GitHub.',
			);
			await commitMerge(page);
			expect(onGitHub(github)).toEqual(committed(ALL(w)));
			// The merged text is a commit on top of theirs.
			expect(github.repo(REPO).commit(github.head(REPO)!)!.parents).toHaveLength(1);
		});
	}

	test('a mix: Keep both, Edit… on an attribute, a block and a file, and each side elsewhere', async ({
		page,
		github,
	}) => {
		await conflicted(page, github);
		await openView(page);
		const picks: Picks = {
			top: 'both',
			alpha: { text: 'effort 6d' },
			beta: { text: 'task b "Beta Merged" {\n  effort 2d\n  allocate dev\n}\n' },
			gamma: 'ours',
			delta: 'theirs',
			more: { text: task('more', 'More', '4d') },
			notes: 'theirs',
		};
		await pick(page, picks);
		// Edit… starts as mine and shows both texts; the effect line says what it does.
		await expect(group(page, 'Alpha').getByTestId('conflict-effect')).toHaveText(
			'Your own text replaces both.',
		);
		await applyToDone(page);
		expect(await call(page, 'texts')).toEqual(committedTexts(picks));
		await commitMerge(page);
		expect(onGitHub(github)).toEqual(committed(picks));
	});
});

/** The files the app holds after the merge is applied (committed ones, plus a file theirs deleted). */
function committedTexts(p: Picks): Record<string, string> {
	const files = committed(p);
	// A file theirs deleted stays in the workspace with its text (nothing is deleted, 8.1 #5).
	files['work/more.tji'] ??= BASE['work/more.tji']!;
	return files;
}

test.describe('two tasks appended at one place', () => {
	const WAYS: ReadonlyArray<[string, Which]> = [
		['Keep mine', 'ours'],
		['Take theirs', 'theirs'],
		['Keep both', 'both'],
		['Edit…', { text: 'task merged "Merged" {\n  effort 3d\n  allocate dev\n}' }],
	];
	for (const [name, w] of WAYS) {
		test(`${name}: plan.tjp is exactly that`, async ({ page, github }) => {
			await openPlan(page, TOKEN_A);
			pushTheirs(github, { 'plan.tjp': APPENDED.theirs });
			await typeAppended(page);
			await syncToConflict(page, () => call(page, 'sync'));
			await openView(page);
			const g = group(page, 'plan.tjp');
			await expect(view(page).getByTestId('conflict-header')).toContainText(
				'1 conflict with GitHub',
			);
			await expect(g).toContainText('Both sides added something here.');
			await expect(g.getByTestId('conflict-mine')).toContainText('task mine');
			await expect(g.getByTestId('conflict-theirs')).toContainText('task theirs');
			if (typeof w === 'object') {
				await choose(g, 'Edit…');
				await typeEdit(g, w.text);
			} else {
				await choose(g, LABEL[w]);
			}
			const done = await applyToDone(page);
			// A block typed without its last line end still ends its line (the text is the region's unit).
			const want = typeof w === 'object' ? { text: `${w.text}\n` } : w;
			expect((await call(page, 'texts'))['plan.tjp']).toBe(APPENDED.of(want));
			if (w === 'theirs') {
				// Theirs is what GitHub has: nothing to send.
				await expect(done).toContainText('It is the same as GitHub, so there is nothing to send.');
				await done.getByTestId('conflict-close').click();
				await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
				expect(onGitHub(github)['plan.tjp']).toBe(APPENDED.theirs);
				return;
			}
			await commitMerge(page);
			expect(onGitHub(github)['plan.tjp']).toBe(APPENDED.of(want));
			if (w === 'both') {
				// Keep both keeps every line of both: mine first, then theirs.
				const text = onGitHub(github)['plan.tjp']!;
				expect(text.indexOf('task mine')).toBeLessThan(text.indexOf('task theirs'));
			}
		});
	}
});

test.describe('while a conflict waits', () => {
	const ALPHA_THEIRS = BASE['plan.tjp']!.replace('effort 3d', 'effort 8d');

	async function alphaConflict(
		page: Page,
		github: FakeGitHub,
		theirs: string = ALPHA_THEIRS,
	): Promise<void> {
		await openPlan(page, TOKEN_A);
		pushTheirs(github, { 'plan.tjp': theirs });
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
		await syncToConflict(page, () => call(page, 'sync'));
	}

	test('Later keeps the text, the queue, the stored conflict and the choices; Apply then is one undo step', async ({
		page,
		github,
	}) => {
		await alphaConflict(page, github);
		const head = github.head(REPO);
		await openView(page);
		await choose(group(page, 'Alpha'), 'Take theirs');
		await view(page).getByTestId('conflict-later').click();
		await expect(view(page)).toBeHidden();
		// Focus is back on what a person can find: the status control, which still says Conflict.
		await expect(control(page)).toBeFocused();
		await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
		await expect(control(page)).toHaveAccessibleName('Sync status: 1 conflict');
		expect((await call(page, 'texts'))['plan.tjp']).toContain('effort 5d');
		expect(github.head(REPO)).toBe(head);
		// Another way to leave the view: Escape. Reopened, the choice is still there.
		await openView(page);
		await expect(group(page, 'Alpha').getByRole('radio', { name: 'Take theirs' })).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(view(page)).toBeHidden();
		await expect(control(page)).toHaveAttribute('data-kind', 'conflict');
		// A reload of the controller's state is the store's: the choice was kept there too.
		expect(await call(page, 'conflicts')).toHaveLength(1);
		// Applied with the kept choice, the merge is one step in the history; undone, my text is back.
		await openView(page);
		await applyToDone(page);
		expect((await call(page, 'texts'))['plan.tjp']).toBe(ALPHA_THEIRS);
		await view(page).getByTestId('conflict-close').click();
		await expect(view(page)).toBeHidden();
		await page.getByRole('button', { name: /^Undo/ }).first().click();
		await expect
			.poll(async () => (await call(page, 'texts'))['plan.tjp'], { timeout: 15_000 })
			.toContain('effort 5d');
	});

	test('editing goes on, and Apply merges the text as it is then, with the earlier choice', async ({
		page,
		github,
	}) => {
		await alphaConflict(page, github);
		await openView(page);
		await choose(group(page, 'Alpha'), 'Take theirs');
		await view(page).getByTestId('conflict-later').click();
		// Meanwhile: a change elsewhere, and a change inside the conflicting line itself.
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 2d', 'effort 4d')).toBe(true);
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 5d', 'effort 6d')).toBe(true);
		await openView(page);
		// The view shows the text now, and the choice for the same conflict is kept.
		await expect(group(page, 'Alpha').getByTestId('conflict-mine')).toHaveText('effort 6d');
		await expect(group(page, 'Alpha').getByRole('radio', { name: 'Take theirs' })).toBeChecked();
		await applyToDone(page);
		const plan = ALPHA_THEIRS.replace('effort 2d', 'effort 4d');
		expect((await call(page, 'texts'))['plan.tjp']).toBe(plan);
		await commitMerge(page);
		expect(onGitHub(github)['plan.tjp']).toBe(plan);
	});

	test('when editing made mine the same as theirs, nothing is left to choose and Apply takes theirs in', async ({
		page,
		github,
	}) => {
		await alphaConflict(page, github);
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 5d', 'effort 8d')).toBe(true);
		await openView(page);
		await expect(view(page).getByTestId('conflict-header')).toHaveText(
			'No conflicts are left. Apply takes in the other side’s changes.',
		);
		await expect(view(page).getByTestId('conflict-group')).toHaveCount(0);
		await expect(apply(page)).toHaveText('Apply');
		await expect(apply(page)).not.toHaveAttribute('aria-disabled', 'true');
		// The status control and the panel do not say "0 conflicts" either.
		await expect(control(page)).toHaveAccessibleName('Sync status: Conflict');
		await applyToDone(page);
		expect((await call(page, 'texts'))['plan.tjp']).toBe(ALPHA_THEIRS);
	});

	test('a conflict that appears meanwhile needs its own choice; the earlier one stays chosen', async ({
		page,
		github,
	}) => {
		// Theirs also changed Beta's effort; mine has not yet.
		const theirs = ALPHA_THEIRS.replace(
			'task b "Beta" {\n  effort 2d',
			'task b "Beta" {\n  effort 9d',
		);
		await alphaConflict(page, github, theirs);
		await openView(page);
		await expect(view(page).getByTestId('conflict-header')).toContainText('1 conflict with GitHub');
		await choose(group(page, 'Alpha'), 'Take theirs');
		await view(page).getByTestId('conflict-later').click();
		expect(
			await call(
				page,
				'replaceText',
				'plan.tjp',
				'task b "Beta" {\n  effort 2d',
				'task b "Beta" {\n  effort 4d',
			),
		).toBe(true);
		await openView(page);
		await expect(view(page).getByTestId('conflict-header')).toContainText(
			'2 conflicts with GitHub',
		);
		await expect(group(page, 'Alpha').getByRole('radio', { name: 'Take theirs' })).toBeChecked();
		await expect(view(page).getByTestId('conflict-left')).toHaveText(
			'Choose what to keep for 1 more conflict.',
		);
		// Apply with one open does not apply: it takes the person to the first conflict that needs a choice.
		// aria-disabled, so Playwright's own enabled check would wait: the press is what is tested.
		// The sheet may still be sliding in: force skips the stable check, so wait until it is in view.
		await expect(apply(page)).toBeInViewport();
		await apply(page).click({ force: true });
		await expect(group(page, 'Beta').getByRole('radio', { name: 'Keep mine' })).toBeFocused();
		await expect(view(page).getByTestId('conflict-done')).toHaveCount(0);
		await choose(group(page, 'Beta'), 'Keep mine');
		await applyToDone(page);
		const plan = ALPHA_THEIRS.replace(
			'task b "Beta" {\n  effort 2d',
			'task b "Beta" {\n  effort 4d',
		);
		expect((await call(page, 'texts'))['plan.tjp']).toBe(plan);
		await commitMerge(page);
		expect(onGitHub(github)['plan.tjp']).toBe(plan);
	});
});

test.describe('a merge that needs a look (26)', () => {
	test('Edit… that brings a new warning: Review and commit opens the Commit sheet, nothing is committed until accepted', async ({
		page,
		github,
	}) => {
		await openPlan(page, TOKEN_A);
		pushTheirs(github, { 'plan.tjp': BASE['plan.tjp']!.replace('effort 3d', 'effort 8d') });
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
		await syncToConflict(page, () => call(page, 'sync'));
		const head = github.head(REPO);
		await openView(page);
		const g = group(page, 'Alpha');
		await choose(g, 'Edit…');
		// A statement said twice: neither side had that warning.
		await typeEdit(g, 'effort 6d\n  priority 100\n  priority 200');
		const done = await applyToDone(page);
		await expect(done.getByTestId('conflict-done-heading')).toHaveText('The merge needs a look');
		await expect(done.getByTestId('conflict-done-heading')).toBeFocused();
		await expect(done.getByTestId('review-warnings')).toBeVisible();
		await expect(done.getByTestId('review-message').first()).toContainText('Warning:');
		await expect(control(page)).toHaveAttribute('data-kind', 'review');
		expect(github.head(REPO)).toBe(head);
		await done.getByTestId('conflict-commit').click();
		await expect(view(page)).toBeHidden();
		await expect(sheet(page)).toBeVisible();
		await expect(sheet(page).getByTestId('review-warnings')).toBeVisible();
		// Nothing is committed by looking.
		expect(github.head(REPO)).toBe(head);
		await sheet(page).getByRole('button', { name: 'Accept the warning and commit' }).click();
		await expect(sheet(page)).toBeHidden();
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
		expect(onGitHub(github)['plan.tjp']).toBe(
			BASE['plan.tjp']!.replace('effort 3d', 'effort 6d\n  priority 100\n  priority 200'),
		);
	});
});

test.describe('a merge that does not schedule', () => {
	test('is listed with Show in text, has no way to commit, and can be fixed in the text', async ({
		page,
		github,
	}) => {
		await openPlan(page, TOKEN_A);
		pushTheirs(github, { 'plan.tjp': BASE['plan.tjp']!.replace('effort 3d', 'effort 8d') });
		expect(await call(page, 'replaceText', 'plan.tjp', 'effort 3d', 'effort 5d')).toBe(true);
		await syncToConflict(page, () => call(page, 'sync'));
		await openView(page);
		const g = group(page, 'Alpha');
		await choose(g, 'Edit…');
		await typeEdit(g, 'effort 5d\n  depends !nope');
		const done = await applyToDone(page);
		await expect(done.getByTestId('conflict-done-heading')).toHaveText(
			'The merge does not schedule',
		);
		await expect(done.getByTestId('conflict-done-heading')).toBeFocused();
		await expect(done.getByTestId('review-errors')).toBeVisible();
		await expect(done.getByTestId('review-message').first()).toContainText('Error:');
		await expect(done.getByRole('button', { name: 'Show in text' })).toBeVisible();
		await expect(done.getByTestId('conflict-commit')).toHaveCount(0);
		await axeView(page, 'the result with errors');
		expect(await kind(page)).toBe('blocked');
		await expect(control(page)).toHaveAttribute('data-kind', 'blocked');
		// The merged text is in the plan; GitHub is untouched.
		expect((await call(page, 'texts'))['plan.tjp']).toContain('depends !nope');
		// Show in text closes the view and brings the editor up.
		await done.getByRole('button', { name: 'Show in text' }).first().click();
		await expect(view(page)).toBeHidden();
		await expect(page.locator('.cm-content')).toBeVisible();
		// Fixed in the text, the merge can be committed (Ctrl+S: nothing blocks it now).
		expect(await call(page, 'replaceText', 'plan.tjp', '\n  depends !nope', '')).toBe(true);
		await expect.poll(() => kind(page), { timeout: 30_000 }).toBe('changes');
		await page.keyboard.press(`${await modKey(page)}+s`);
		await expect(sheet(page)).toBeVisible();
		await expect(sheet(page).getByRole('heading', { name: 'Commit the merge' })).toBeVisible();
		await sheet(page).getByTestId('commit-button').click();
		await expect(control(page)).toHaveAttribute('data-kind', 'saved', { timeout: 60_000 });
		expect(onGitHub(github)['plan.tjp']).toBe(BASE['plan.tjp']!.replace('effort 3d', 'effort 5d'));
	});
});

test('accessibility, light and dark: the groups, an open Edit…, and the result', async ({
	page,
	github,
}) => {
	const both = async (what: string): Promise<void> => {
		for (const scheme of ['light', 'dark'] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await axeView(page, `${what} (${scheme})`);
		}
	};
	await conflicted(page, github);
	await openView(page);
	await both('the view, nothing chosen');
	await choose(group(page, 'Alpha'), 'Take theirs');
	await choose(group(page, 'plan.tjp', 'text'), 'Edit…');
	await both('the view with an Edit… open');
	// The keyboard: arrows move between the choices of a radio group, as in any radio group.
	const alpha = group(page, 'Alpha');
	await alpha.getByRole('radio', { name: 'Take theirs' }).focus();
	await page.keyboard.press('ArrowLeft');
	await expect(alpha.getByRole('radio', { name: 'Keep mine' })).toBeChecked();
	await pick(page, ALL('ours'));
	await applyToDone(page);
	await both('the result');
});
