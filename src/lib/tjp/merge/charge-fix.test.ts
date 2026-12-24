// SPDX-License-Identifier: GPL-2.0-or-later
// One merged text beside its versions (charge-fix.ts); whole merges are in charges.test.ts.
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../../workspace/workspace';
import { readCosts, type CostModel } from './charge-model';
import { settle, withEdits } from './charge-fix';
import { drive, treeSteps } from './file';

const E = 'plan.tjp';
const HEAD =
	'project p "P" 2026-01-05 +6m\naccount c "C" {\n  account l "L"\n  account o "O"\n}\naccount r "R"\n';
const filesOf = (body: string, head = HEAD) => new Map([[E, head + body]]);
const read = (body: string, head = HEAD): CostModel => {
	const files = filesOf(body, head);
	const snap = createWorkspace({ entry: E, files: Object.fromEntries(files) }).snapshot();
	const ctx = { includes: snap.includes, files: snap.files };
	return drive(readCosts(files, E, (p, text) => treeSteps(ctx, p, text)));
};
/** What `prefer` makes of a merged text, or why nothing. */
function settled(
	[base, ours, theirs, merged]: readonly [string, string, string, string],
	prefer: 'ours' | 'theirs' | null = null,
	head = HEAD,
): string {
	const files = filesOf(merged, head);
	const r = settle(read(merged, head), [read(base), read(ours), read(theirs)], files, prefer);
	if (r.stuck) return 'stuck';
	if (r.open.length > 0) return `open ${r.open.map((t) => t.id).join()}`;
	return (withEdits(files, r.edits).get(E) ?? '').slice(head.length);
}
const task = (group: string, inside: string): string =>
	`task a "A" {\n${group}  task b "B" {\n    length 1d\n${inside}  }\n}\n`;
const L = '  chargeset l\n';

describe('settle', () => {
	it('leaves alone what is right, and what a version has wrong itself', () => {
		const fine = task(L, '    charge 5 onend\n');
		expect(settled([fine, fine, fine, fine])).toBe(fine);
		const bare = task('', '    charge 5 onend\n');
		expect(settled([bare, bare, bare, bare])).toBe(bare);
	});
	it('takes out an account the group gives now', () => {
		const inside = '    chargeset l\n    charge 5 onend\n';
		const all = [task('', ''), task(L, ''), task('', inside), task(L, inside)] as const;
		expect(settled(all)).toBe(task(L, '    charge 5 onend\n'));
	});
	it('leaves open what no version decides, and writes what the preferred one has', () => {
		const inside = '    chargeset o\n    charge 5 onend\n';
		const all = [task('', ''), task(L, ''), task('', inside), task(L, inside)] as const;
		expect(settled(all)).toBe('open a.b');
		expect(settled(all, 'ours')).toBe(task(L, ''));
		expect(settled(all, 'theirs')).toBe(
			task(L, '    purge chargeset\n    chargeset o\n    charge 5 onend\n'),
		);
	});
	it('writes into a body without a line of its own, and into none', () => {
		const versions = (inner: string) =>
			[
				'task a "A" {\n  chargeset l\n  task b "B" { length 1d }\n}\n',
				`task a "A" {\n  task b "B" { length 1d }\n}\n`,
				`task a "A" {\n  chargeset l\n  task b "B" ${inner}\n}\n`,
				`task a "A" {\n  task b "B" ${inner}\n}\n`,
			] as const;
		expect(settled(versions('{ charge 5 onend }'), 'theirs')).toContain(
			'  task b "B" { chargeset l charge 5 onend }\n',
		);
	});
	it('puts an account that is gone, or has others in it, right', () => {
		const versions = [
			task(L, ''),
			task(L, ''),
			task(L, '    purge chargeset\n    chargeset o\n    charge 5 onend\n'),
			task(L, '    purge chargeset\n    chargeset o\n    charge 5 onend\n'),
		] as const;
		const divided = HEAD.replace('account o "O"', 'account o "O" { account sub "Sub" }');
		expect(settled(versions, null, divided)).toBe('open a.b');
		expect(settled(versions, 'theirs', divided)).toContain('chargeset sub\n    charge 5 onend\n');
		const without = HEAD.replace('  account o "O"\n', '');
		// The first one of the same kind is what the group has.
		expect(settled(versions, 'theirs', without)).toBe(task(L, '    charge 5 onend\n'));
		const none = 'project p "P" 2026-01-05 +6m\n';
		expect(settled(versions, 'theirs', none)).not.toMatch(/charge/);
	});
	it('is stuck where a scenario has a say', () => {
		const inside = '    chargeset o\n    slow:chargeset l\n    charge 5 onend\n';
		const all = [task('', ''), task(L, ''), task('', inside), task(L, inside)] as const;
		expect(settled(all)).toBe('open a.b');
		expect(settled(all, 'theirs')).toBe('stuck');
	});
});
