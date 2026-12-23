// SPDX-License-Identifier: GPL-2.0-or-later
// setLimit (phase-5.md 5.4): one limit in the `limits` statement of a task or a person. The oracle:
// - the first is a statement of its own, by the place of `allocate` in a task and `workinghours` in a
//   person, above everything below them; another changes only the statement there is, and the last one
//   takes the statement with it;
// - the statement then says the same limits with that one set, added at the end or gone.
// Only plans where no group and nothing at file level has limits a person takes over: what the edit
// repeats then is in src/lib/tjp/edit/depth-limits-testing.ts. A generated plan has no limits, so some
// cases give the task or person some first (`Drawn.prior`).
import type { EditIntent } from '../../../src/lib/tjp/edit/types';
import { stmtZone, type Facts, type PropSem, type StmtF, type TaskF } from '../gen/facts';
import { normValue } from '../gen/sem';
import type { Rng } from '../gen/rng';
import type { Drawn, Family } from './types';
import { firstZone, giveLine, own } from './util';
import '../../../src/lib/tjp/edit/limits';

type Set = Extract<EditIntent, { type: 'setLimit' }>;
/** Loose enough for the work of a generated plan to fit in. */
const VALUES: Readonly<Record<string, readonly string[]>> = {
	dailymax: ['7h', '8h', '1d'],
	weeklymax: ['35h', '40h', '5d'],
	monthlymax: ['160h', '4w'],
	dailymin: ['1h', '2h'],
};
const LIMIT = String.raw`(?:daily|weekly|monthly)?(?:max|min)(?:imum)? [\d.]+ ?[a-z]+`;

/** `dailymax 6h` and the like in a statement's text; null when it says more than that. */
function entries(text: string): string[] | null {
	const t = normValue(text);
	if (!new RegExp(`^\\{(?: ${LIMIT})* \\}$`).test(t)) return null;
	return t.match(new RegExp(LIMIT, 'g')) ?? [];
}

const last = (t: TaskF): StmtF | undefined => own(t, 'limits').pop();
const find = (f: Facts, i: Set): TaskF | undefined =>
	(i.of === 'task' ? f.byId : f.resById).get(i.id);

const simple = (f: Facts, t: TaskF, of: Set['of']): boolean => {
	const all = t.stmts.filter((s) => s.key === 'limits');
	const up = t.parent === null ? undefined : f.resById.get(t.parent);
	return (
		t.macroWords.size === 0 &&
		all.length < 2 &&
		all.every((s) => s.scenario === null && s.body !== null && entries(s.text) !== null) &&
		(of === 'task' || !up || (!up.stmts.some((s) => s.key === 'limits') && simple(f, up, of)))
	);
};

function draw(f: Facts, rng: Rng): Drawn | null {
	const of = rng.chance(0.5) ? 'task' : 'resource';
	if (
		of === 'resource' &&
		Object.values(f.topElems).some((es) => es.some((e) => e.key === 'limits'))
	)
		return null;
	const all = (of === 'task' ? f.tasks : f.resTree).filter((t) => simple(f, t, of));
	if (all.length === 0) return null;
	const t = rng.pick(all);
	const limit = rng.pick(Object.keys(VALUES));
	const value = rng.pick(VALUES[limit] ?? []);
	const intent: Set = { type: 'setLimit', of, id: t.id, limit, value };
	const refuse = (more: Partial<Set>): Drawn => ({
		intent: { ...intent, ...more },
		mustRefuse: ['invalid-value', 'macro-in-body', 'text-only', 'unknown-target'],
	});
	if (rng.chance(0.05)) return refuse({ limit: 'yearlymax' });
	if (rng.chance(0.05)) return refuse({ value: '4' });
	const there = last(t) ? entries((last(t) as StmtF).text) : [];
	const one = there?.[0]?.split(' ')[0];
	if (one) return { intent: rng.chance(0.4) ? { ...intent, limit: one, value: null } : intent };
	if (!f.frameDates || !t.body || !rng.chance(0.6)) return { intent };
	const more = rng.chance(0.5) ? ' monthlymax 170h' : '';
	const { change } = giveLine(f, t.body, `limits { dailymax 6h${more} }`);
	const next = rng.chance(0.4) ? { ...intent, limit: 'dailymax', value: null } : intent;
	return { intent: next, prior: [change] };
}

export const limitsFamily: Family = {
	name: 'limits',
	types: ['setLimit'],
	draw: (_type, f, _sem, rng, aim) => (aim ? null : draw(f, rng)),
	region(intent, f) {
		const t = intent.type === 'setLimit' ? find(f, intent) : undefined;
		if (intent.type !== 'setLimit' || !t) return [];
		const s = last(t);
		return s ? stmtZone(f, s) : firstZone(f, t, intent.of);
	},
	expect(sem, f, intent) {
		const out = structuredClone(sem);
		if (intent.type !== 'setLimit') return out;
		const list: PropSem[] = intent.of === 'task' ? out.tasks : out.resources;
		const item = list.find((x) => x.id === intent.id);
		const t = find(f, intent);
		if (!item || !t) return out;
		const was = entries(last(t)?.text ?? '{ }') ?? [];
		const named = (e: string): boolean => e.startsWith(`${intent.limit} `);
		const set = `${intent.limit} ${intent.value}`;
		const now =
			intent.value === null
				? was.filter((e) => !named(e))
				: was.some(named)
					? was.map((e) => (named(e) ? set : e))
					: [...was, set];
		if (now.length > 0) item.attrs['limits'] = [`{ ${now.join(' ')} }`];
		else delete item.attrs['limits'];
		return out;
	},
};
