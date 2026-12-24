// SPDX-License-Identifier: GPL-2.0-or-later
// Two people freeze one plan (ADR-0029): a conflict in the bookings file, in which either side is a valid
// answer, and the next freeze writes the file again. Needs the built engine, as freeze.engine.test.ts does.
import { describe, expect, it, vi } from 'vitest';
import { freezeOutcome, frozenTexts, planFreeze } from '../edit/freeze-plan';
import { HAS_ENGINE, planOf, read, run } from '../edit/freeze-testing';
import { mergeAll, resolveAll, resolveEach } from './testing';

vi.setConfig({ testTimeout: 120_000 });
type Texts = Record<string, string>;
const ENTRY = 'day.tjp';
const BOOKED = 'day-bookings.tji';

async function freeze(files: Texts, day: string): Promise<Texts> {
	const p = planOf(files, ENTRY);
	const plan = planFreeze(p.ask(await run(files, ENTRY), day));
	if (plan.status !== 'ready') throw new Error(JSON.stringify(plan));
	const texts = frozenTexts(p.workspace.snapshot(), p.index(), plan.intent);
	if ('status' in texts) throw new Error(JSON.stringify(texts));
	return texts as Texts;
}

describe.skipIf(!HAS_ENGINE)('two freezes in a merge', () => {
	const plain: Texts = { [ENTRY]: read(ENTRY) };

	it.each([
		['the first freeze of both', plain, null],
		['a freeze of both on a frozen plan', plain, '2026-01-14'],
	])('%s: either side is a valid plan, and the next freeze fits', async (_, start, first) => {
		const base = first ? await freeze(start, first) : start;
		const ours = await freeze(base, '2026-01-21');
		const theirs = await freeze(base, '2026-01-26');
		const m = mergeAll(ENTRY, base, ours, theirs);
		expect(m.conflicts.some((c) => c.file === BOOKED)).toBe(true);
		for (const take of ['ours', 'theirs'] as const) {
			const side = Object.fromEntries(resolveEach(m, take)) as Texts;
			if (take === 'ours') expect(side).toEqual(ours);
			else expect(side).toEqual(theirs);
			const before = await run(side, ENTRY);
			expect(before.ok).toBe(true);
			const after = await run(await freeze(side, '2026-02-02'), ENTRY);
			expect(freezeOutcome(before, after, 'plan')).toMatchObject({ errors: [], moved: [] });
		}
	});

	it('merges with another person’s edit; a last task added meanwhile is kept with "both"', async () => {
		const ours = await freeze(plain, '2026-01-21');
		const inside = plain[ENTRY]?.replace('effort 20d', 'effort 25d') ?? '';
		expect(mergeAll(ENTRY, plain, ours, { [ENTRY]: inside }).conflicts).toEqual([]);
		// Both add a statement at the end of the main file.
		const late = `${plain[ENTRY]}task late "Late" { effort 2d allocate ann }\n`;
		const m = mergeAll(ENTRY, plain, ours, { [ENTRY]: late });
		expect(m.conflicts).toMatchObject([{ file: ENTRY, both: true }]);
		const files = Object.fromEntries(resolveAll(m, 'both')) as Texts;
		const before = await run(files, ENTRY);
		expect(before.ok).toBe(true);
		const next = await freeze(files, '2026-02-02');
		expect(next[ENTRY]?.endsWith(`include "${BOOKED}"\n`)).toBe(true);
		expect(freezeOutcome(before, await run(next, ENTRY), 'plan')).toMatchObject({ moved: [] });
	});
});
