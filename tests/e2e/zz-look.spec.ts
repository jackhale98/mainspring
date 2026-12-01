import { expect, test } from './lib/fixtures';
import { pushTheirs, seedConflict, typeMine } from './lib/conflict-rig';
import { choose, group, openView, syncToConflict, applyToDone } from './lib/conflict-view-rig';
import { TOKEN_A, call, openPlan } from './lib/sync-rig';

const OUT = '/tmp/claude-0/-home-user-mainspring/d4a5ef7f-179b-5a9d-be42-b617c358c672/scratchpad';

test('look', async ({ page, github }, info) => {
	seedConflict(github);
	if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
	await openPlan(page, TOKEN_A);
	pushTheirs(github);
	await typeMine(page);
	await syncToConflict(page, () => call(page, 'sync'));
	await openView(page);
	await page.screenshot({ path: `${OUT}/look-${info.project.name}-1.png` });
	await choose(group(page, 'Alpha'), 'Take theirs');
	await choose(group(page, 'plan.tjp', 'text'), 'Edit…');
	await page.screenshot({ path: `${OUT}/look-${info.project.name}-2.png` });
	await group(page, 'Beta Mine').scrollIntoViewIfNeeded();
	await page.screenshot({ path: `${OUT}/look-${info.project.name}-3.png` });
	expect(1).toBe(1);
	void applyToDone;
});
