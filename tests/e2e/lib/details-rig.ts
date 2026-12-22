// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The settings of the task or person details, or of the project, wherever they are (phase-4.md 39, T34): a desktop's side panel has
 * every field open, and the sheet of a phone or a tablet has short rows that open to the same fields.
 */
import { expect, type Locator } from '@playwright/test';
import type { RowKey } from '../../../src/lib/inspector/rows';
import type { ProjectRow } from '../../../src/lib/inspector/project-rows';
import type { PersonRow } from '../../../src/lib/resources/person-rows';
import { detailStrings } from '../../../src/lib/strings-details';

/**
 * Opens these settings in the details `panel`, so that their fields can be found: nothing to do in
 * the side panel; in a sheet, the row's press, or "Add a setting" for one the plan does not set.
 */
export async function openSettings(
	panel: Locator,
	...keys: (RowKey | PersonRow | ProjectRow | 'health')[]
): Promise<void> {
	// The details are a chunk of their own: wait for either layout. Only the sheet has rows.
	await expect(panel.locator('[data-detail], h3, [data-beside]').first()).toBeVisible({
		timeout: 30_000,
	});
	if ((await panel.locator('[data-detail]').count()) === 0) return;
	for (const key of keys) {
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
