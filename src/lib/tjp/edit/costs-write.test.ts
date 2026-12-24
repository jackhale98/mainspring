// SPDX-License-Identifier: GPL-2.0-or-later
// Where cost statements are written, and the check behind every cost edit. The whole edits are in costs.test.ts.
import { describe, expect, it } from 'vitest';
import { costsOf } from './costs-facts';
import {
	accountOps,
	chargeOps,
	checked,
	costsBroken,
	followers,
	lockRefusal,
	removeSites,
	shield,
} from './costs-write';
import { afterEdit } from './task-verify';
import { setup } from './testing';
import { isRefused, type EditContext, type EditOp, type Refused } from './types';

const HEAD =
	'project p "P" 2026-01-05 +6m\naccount c "C" { account l "L" account o "O" }\naccount r "R"\nmacro who [ allocate x ]\n';
const open = (body: string) => {
	const { snap, index } = setup(`${HEAD}${body}`);
	const ctx: EditContext = { ws: snap, index, opts: {} };
	const task = (id: string) => {
		const sym = index.tasks.get(id);
		if (!sym) throw new Error(id);
		return sym;
	};
	const apply = (ops: EditOp[] | Refused): string => {
		if (isRefused(ops)) return ops.reason;
		return afterEdit(ctx, ops, (id) => id)
			.snap.files.get('plan.tjp')!
			.text.toString()
			.slice(HEAD.length);
	};
	return { ctx, task, apply, costs: costsOf(snap, index) };
};

describe('the place of a statement', () => {
	it('is the start for an account, and behind the last one for a charge', () => {
		const { ctx, task, apply } = open('task a "A" {\n  length 1d\n}\n');
		expect(apply(accountOps(ctx, task('a'), ['chargeset l']))).toBe(
			'task a "A" {\n  chargeset l\n  length 1d\n}\n',
		);
		const b = open('task a "A" {\n  chargeset l\n  length 1d\n  charge 1 onstart\n}\n');
		expect(b.apply(chargeOps(b.ctx, b.task('a'), ['charge 2 onend']))).toContain(
			'charge 1 onstart\n  charge 2 onend\n',
		);
		const purge = open('task a "A" {\n  length 1d\n  purge chargeset\n}\n');
		expect(purge.apply(accountOps(purge.ctx, purge.task('a'), ['chargeset l']))).toContain(
			'purge chargeset\n  chargeset l\n}',
		);
	});
	it('is not in front of a macro call, nor behind a subtask', () => {
		const { ctx, task, apply } = open('task a "A" {\n  ${who}\n  length 1d\n}\n');
		expect(apply(accountOps(ctx, task('a'), ['chargeset l']))).toContain('${who}\n  chargeset l\n');
		const b = open('task a "A" {\n  ${who}\n  task x "X"\n  length 1d\n}\n');
		expect(b.apply(accountOps(b.ctx, b.task('a'), ['chargeset l']))).toContain(
			'${who}\n  chargeset l\n  task x',
		);
	});
});

describe('removeSites', () => {
	it('takes the braces along when nothing else is in them', () => {
		const { ctx, task, apply, costs } = open('task a "A" {\n  chargeset l\n}\n');
		expect(apply(removeSites(ctx, task('a'), costs.own(task('a'))))).toBe('task a "A"\n');
	});
});

describe('followers and shield', () => {
	it('go down to the first task with an account of its own', () => {
		const { ctx, task, apply, costs } = open(
			'task a "A" {\n  task b "B" {\n    chargeset l\n    task c "C"\n  }\n  task d "D" {\n    purge chargeset\n  }\n  task e "E"\n}\n',
		);
		expect(followers(costs, task('a')).map((s) => s.id)).toEqual(['a.b', 'a.e']);
		expect(apply(shield(ctx, task('a')))).toContain('    purge chargeset\n    chargeset l\n');
	});
});

describe('costsBroken', () => {
	const same = (id: string): string => id;
	const verdict = (body: string, insert: string) => {
		const at = HEAD.length + body.indexOf('|');
		const clean = open(body.replace('|', ''));
		const op: EditOp = {
			file: 'plan.tjp',
			from: at,
			to: at,
			insert,
			element: { from: at, to: at },
		};
		const edited = afterEdit(clean.ctx, [op], same);
		return costsBroken(clean.ctx, edited, ['a', 'a.b'], same)?.reason ?? null;
	};
	it('finds an amount without an account and two of one kind', () => {
		expect(verdict('task a "A" { | task b "B" { charge 5 onstart } }\n', '')).toBeNull();
		expect(
			verdict('task a "A" { chargeset l | task b "B" { charge 5 onstart } }\n', 'purge chargeset'),
		).toBe('charge-no-account');
		expect(verdict('task a "A" { | task b "B" { chargeset l } }\n', 'chargeset o')).toBe(
			'cost-form',
		);
		expect(verdict('task a "A" { | task b "B" { chargeset l } }\n', 'chargeset r')).toBeNull();
	});
	it('stops `checked`, which gives the ops otherwise', () => {
		const { ctx, task, costs } = open(
			'task a "A" {\n  chargeset l\n  task b "B" { charge 5 onstart }\n}\n',
		);
		const ops = removeSites(ctx, task('a'), costs.own(task('a')));
		if (isRefused(ops)) throw new Error(ops.reason);
		expect(checked(ctx, ops, ['a', 'a.b'])).toMatchObject({ reason: 'charge-no-account' });
		expect(checked(ctx, ops, ['a'])).toEqual(ops);
	});
});

describe('lockRefusal', () => {
	it('tells a macro from the forms the app does not write', () => {
		expect(lockRefusal('macro', [])).toMatchObject({ reason: 'text-only', textOnly: 'macro-call' });
		expect(lockRefusal('split', [])).toMatchObject({ reason: 'cost-form' });
	});
});
