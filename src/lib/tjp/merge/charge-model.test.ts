// SPDX-License-Identifier: GPL-2.0-or-later
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { applyIntent } from '../edit/apply';
import '../edit/costs';
import { costsOf, idsOf } from '../edit/costs-facts';
import { planCosts } from '../edit/costs-model';
import { linkCorpora } from '../edit/links-testing';
import { textsAfter } from '../edit/testing';
import { createWorkspace, type WorkspaceSnapshot } from '../../workspace/workspace';
import { buildIndex, type SymbolIndex } from '../index';
import { after, BASES, step } from './charges-testing';
import { HIDDEN, idsIn, readCosts, type CostModel } from './charge-model';
import { drive, treeSteps } from './file';

vi.setConfig({ testTimeout: 300_000 });
const E = 'plan.tjp';

function modelOf(snap: WorkspaceSnapshot): CostModel {
	const files = new Map([...snap.files].map(([p, f]) => [p, f.text.toString()]));
	const ctx = { includes: snap.includes, files: snap.files };
	return drive(readCosts(files, snap.entry, (p, text) => treeSteps(ctx, p, text)));
}
const open = (files: Record<string, string>) => {
	const snap = createWorkspace({ entry: E, files }).snapshot();
	return { snap, index: buildIndex(snap, undefined, { cache: null }) };
};
const read = (text: string): CostModel => modelOf(open({ [E]: text }).snap);

/** What the index and costs-facts.ts say, in the words of the model; tasks neither can name are left out. */
function compared(snap: WorkspaceSnapshot, index: SymbolIndex): number {
	const model = modelOf(snap);
	const plan = planCosts(snap, index);
	const costs = costsOf(snap, index);
	expect([...model.accounts.values()].map((a) => [a.id, a.top, a.group, a.people])).toEqual(
		plan.accounts.map((a) => [a.id, a.top, a.group, a.people]),
	);
	if (plan.on) expect(model.balance).toEqual([plan.on.cost, plan.on.revenue]);
	let n = 0;
	for (const t of index.tasks.values()) {
		const mine = model.tasks.get(t.id);
		if (!mine || t.expandedOnly || t.idSource !== 'text') continue;
		const f = costs.of(t);
		expect(
			mine.sets.some((s) => s.startsWith(HIDDEN)),
			t.id,
		).toBe(f.unknown !== null);
		if (f.unknown) continue;
		expect([t.id, mine.sets.flatMap(idsIn)]).toEqual([t.id, idsOf(f.inForce)]);
		const charges = mine.own.filter((s) => s.what === 'charge').length;
		expect([t.id, charges]).toEqual([t.id, f.own.filter((s) => s.what === 'charge').length]);
		n++;
	}
	return n;
}

describe('readCosts says what the edit API says', () => {
	it('of every golden plan, as it is and with costs on', () => {
		let n = 0;
		for (const c of linkCorpora()) {
			n += compared(c.snap, c.index);
			const r = applyIntent(c.snap, c.index, { type: 'setUpCosts', rate: '400', currency: '' });
			if (r.status !== 'edit') continue;
			const snap = createWorkspace({
				entry: c.snap.entry,
				files: textsAfter(c.snap, r),
			}).snapshot();
			n += compared(snap, buildIndex(snap, undefined, { cache: null }));
		}
		expect(n).toBeGreaterThan(1000);
	});
	it('of a plan after random edits', () => {
		const steps = fc.array(step, { minLength: 1, maxLength: 5 });
		fc.assert(
			fc.property(fc.constantFrom(...BASES), steps, (base, list) => {
				const { snap, index } = open({ [E]: after(base, list) });
				compared(snap, index);
			}),
			{ numRuns: 60, seed: 5 },
		);
	});
});

describe('what a statement says', () => {
	const HEAD = 'project p "P" 2026-01-05 +6m\naccount c "C" { account l "L" account o "O" }\n';
	const own = (body: string, before = '') =>
		read(`${HEAD}${before}task a "A" {\n${body}\n}\n`)
			.tasks.get('a')
			?.own.map((s) => `${s.what} ${s.text}`);
	it('is its text without blanks and comments', () => {
		expect(own('chargeset  l /* x */ 30% , o 70% # y\ncharge  5\tonstart # z')).toEqual([
			'set l 30%, o 70%',
			'charge charge 5 onstart',
		]);
		expect(own('purge chargeset\nflags x\npurge flags')).toEqual(['purge purge chargeset']);
	});
	it('is hidden for another scenario, and in a macro that may say one', () => {
		expect(own('slow:chargeset l')).toEqual(['hidden slow:chargeset l']);
		expect(own('effort 1d\n${m}', 'macro m [ chargeset l ]\n')).toEqual(['hidden ${m}']);
		expect(own('effort 1d\n${m}', 'macro m [ priority 7 ]\n')).toEqual([]);
	});
	it('ends before a macro call that starts another statement', () => {
		expect(own('chargeset l\n${m}', 'macro m [ priority 7 ]\n')).toEqual(['set l']);
		expect(own('chargeset l\n${m}', 'macro m [ , o 5% ]\n')).toEqual(['hidden chargeset l\n${m}']);
	});
	it('counts for a supplement and an included file', () => {
		const { snap } = open({
			[E]: `${HEAD}task a "A" { chargeset l }\ninclude "b.tji" { taskprefix a }\nsupplement task a { charge 5 onend }\n`,
			'b.tji': 'task b "B" { charge 7 onend }\n',
		});
		const m = modelOf(snap);
		expect(m.tasks.get('a')?.own).toHaveLength(2);
		expect(m.tasks.get('a.b')).toMatchObject({ file: 'b.tji', sets: ['l'] });
	});
	it('notes a second account with one id', () => {
		expect(read(`${HEAD}account l "Again"\n`).twice.map((a) => a.id)).toEqual(['l']);
	});
});
