// SPDX-License-Identifier: GPL-2.0-or-later
// Which errors hold a cloud plan's text back (hold.ts): those the text at the service does not have.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeCloud } from './cloud-testing';
import { ErrorHold } from './hold';
import { engineMessage, type Device, type Judge } from './sync-testing';

const opened: Device[] = [];
afterEach(() => {
	for (const d of opened.splice(0)) d.dispose();
});

/** `# id` lines are errors of that id. */
const judge: Judge = (f) => ({
	messages: [...f['plan.tjp']!.matchAll(/# (\w+)/g)].map((m) => engineMessage('error', m[1]!)),
});

async function rig(text: string) {
	const cloud = new FakeCloud({ 'plan.tjp': `project d "D" 2027-01-04 +3m\n${text}# end\n` });
	const { d } = await cloud.device('me', { judge });
	opened.push(d);
	const hold = new ErrorHold(d.c.core);
	const check = async () => (await d.runner.checked(d.ws.snapshot().version))!;
	const held = async () => (await hold.of(await check()))?.errors.map((e) => e.messageId) ?? null;
	return { d, hold, check, held };
}

describe('errors that hold a text back', () => {
	it('are those the base does not have, counted by their id', async () => {
		const { d, held } = await rig('# a\n');
		expect(await held()).toBeNull();
		d.type('plan.tjp', '# end', '# b\n# end');
		expect(await held()).toEqual(['b']);
		d.type('plan.tjp', '# b', '# a');
		expect(await held()).toEqual(['a', 'a']);
	});

	it('schedule the base once', async () => {
		const { d, held } = await rig('# a\n');
		await held();
		d.type('plan.tjp', '# end', '# b\n# end');
		await held();
		expect(d.runner.others).toBe(1);
	});

	it('know the base from the check of what was saved', async () => {
		const { d, hold, check, held } = await rig('# a\n');
		d.type('plan.tjp', '# end', '# b\n# end');
		await d.c.core.setBase({ ...d.c.core.base, files: new Map(Object.entries(d.texts())) });
		hold.saved(await check());
		expect(await held()).toBeNull();
		expect(d.runner.others).toBe(0);
	});

	it('are all of them when the base cannot be scheduled, or the engine gave no result', async () => {
		const { d, hold, check, held } = await rig('# a\n');
		vi.spyOn(d.runner, 'scheduleOther').mockResolvedValue(null as never);
		expect(await held()).toEqual(['a', 'end']);
		const c = await check();
		// The engine failed: another result may let it go.
		expect(await hold.of({ ...c, record: null, errors: [] })).toEqual({ errors: [], engine: true });
	});

	it('a base that schedules, and a text that does not without saying why, is held', async () => {
		const { d, hold, check } = await rig('');
		d.runner.judge = (f) => ({ ok: !f['plan.tjp']!.includes('# b') });
		d.type('plan.tjp', '# end', '# b');
		expect(await hold.of(await check())).toEqual({ errors: [], engine: false });
	});

	it('of a merge that is not at the service yet are all of them, whatever the base has', async () => {
		const { d, held } = await rig('# a\n');
		d.type('plan.tjp', 'project d', 'project e');
		expect(await held()).toBeNull();
		const { base } = d.c.core;
		await d.c.core.setBase({ ...base, merge: { chain: null } as never });
		expect(d.c.core.merging()).toBe(true);
		expect(await held()).toEqual(['a', 'end']);
	});
});
