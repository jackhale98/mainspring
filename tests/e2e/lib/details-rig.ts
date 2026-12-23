// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The settings of the task or person details, or of the project, wherever they are (phase-4.md 39,
 * T34; ADR-0025 #4): a desktop's side panel has the main fields open and the rest in named sections
 * that fold, and the sheet of a phone or a tablet has short rows that open to the same fields.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import type { RowKey } from '../../../src/lib/inspector/rows';
import type { Section } from '../../../src/lib/inspector/sections';
import type { ProjectRow } from '../../../src/lib/inspector/project-rows';
import type { PersonRow } from '../../../src/lib/resources/person-rows';
import { detailStrings } from '../../../src/lib/strings-details';

/** Which named section of the side panel holds a setting; one that is not here is always open. */
const SECTION_OF: Partial<Record<string, Section>> = {
	why: 'why',
	followedBy: 'successors',
	start: 'scheduling',
	end: 'scheduling',
	minstart: 'scheduling',
	maxend: 'scheduling',
	scheduling: 'scheduling',
	priority: 'scheduling',
	milestone: 'scheduling',
	note: 'more',
	responsible: 'more',
	flags: 'more',
	issue: 'more',
	booked: 'booked',
	hours: 'hours',
	leaves: 'leaves',
	rate: 'contact',
	email: 'contact',
	login: 'contact',
	contact: 'contact',
	managers: 'managers',
	limits: 'limits',
	shifts: 'shifts',
	placeholder: 'placeholder',
	text: 'text',
};

/** The row of Settings (a desktop, a tablet) that holds a setting of the project. */
const ROW_OF: Partial<Record<string, string>> = {
	daily: 'hours',
	week: 'hours',
	timeformat: 'format',
	currency: 'format',
};

/** The plan's settings: a phone's project sheet, or Settings beside the view (ADR-0025 #5). */
export const planSettings = (page: Page): Locator =>
	page.locator('dialog[open][data-testid="project-settings"], [data-testid="settings-panel"]');

export async function openPlanSettings(page: Page): Promise<Locator> {
	await page.getByTestId('settings-button').click();
	await expect(planSettings(page)).toBeVisible({ timeout: 20_000 });
	return planSettings(page);
}

/** Closed with Escape, with the focus in it. */
export async function closePlanSettings(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await expect(planSettings(page)).toBeHidden();
}

/** Opens a named section of the side panel, when the details are there and it is closed. */
export async function openSection(panel: Locator, name: Section): Promise<void> {
	const section = panel.locator(`details[data-section="${name}"]`);
	if ((await section.count()) === 0) return;
	if ((await section.getAttribute('open')) === null) await section.locator('> summary').click();
	await expect(section).toHaveAttribute('open', '');
}

/** "Show source" of the details, in their last section on a desktop; its sheet is on screen after it. */
export async function showSource(page: Page): Promise<void> {
	const details = page.locator('[data-testid="inspector"], dialog[open]').filter({
		has: page.locator('[data-section="text"], [data-detail]'),
	});
	await openSection(details, 'text');
	await details.getByRole('button', { name: 'Show source' }).click();
}

/**
 * Opens these settings in the details `panel`, so that their fields can be found: in the
 * side panel, their named section; in a sheet, the row's press, or "Add a setting" for one the plan does not set.
 */
export async function openSettings(
	panel: Locator,
	...keys: (RowKey | PersonRow | ProjectRow | 'health')[]
): Promise<void> {
	// The details are a chunk of their own: wait for either layout. Only the sheet has rows.
	await expect(panel.locator('[data-detail], h3, [data-beside]').first()).toBeVisible({
		timeout: 30_000,
	});
	if ((await panel.locator('[data-detail]').count()) === 0) {
		const section = (k: string) => (k.startsWith('custom:') ? 'fields' : SECTION_OF[k]);
		for (const name of new Set(keys.map(section))) if (name) await openSection(panel, name);
		return;
	}
	const rows = (await panel.locator('[data-detail="format"]').count()) > 0 ? ROW_OF : {};
	for (const key of keys.map((k) => rows[k] ?? k)) {
		const row = panel.locator(`[data-detail="${key}"]`);
		if ((await row.count()) === 0) {
			await panel.getByRole('button', { name: detailStrings.add }).click();
			await panel.locator(`[data-offer="${key}"]`).click();
		} else if ((await row.getAttribute('open')) === null) {
			await row.locator('summary').click();
		}
		await expect(row).toHaveAttribute('open', '');
	}
}
