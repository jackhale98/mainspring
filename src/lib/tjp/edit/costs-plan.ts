// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * `setUpCosts`, `turnOffCosts`, `setDefaultRate` and `addAccount` (ADR-0030): what costs need at the top
 * level of the plan.
 *
 * - **Turning on** writes the block of phase-5.md release 11 after the project header, with a blank line
 *   above it, and below it where text follows: the rate, the accounts (an id that is taken gets a number),
 *   `balance`. The currency goes into the header. Each top-level task gets the first cost account at the
 *   start of its body, unless something in it says anything about accounts, or a macro may; those are
 *   `leftOut` (costs-read.ts), and never stop the edit.
 * - **Accounts of an earlier time** are used again: then only `balance` is written, below the later of the
 *   two, which is where turning off took it from, and tasks without an account get theirs.
 * - **A rate** in the text gets the new number where it stands. A new one goes after the header, because
 *   only people declared below it get it.
 * - Several `rate` or `balance` lines, or one a macro may write, are `cost-form` or `text-only`: which one
 *   holds is not something to guess.
 */
import { costAccountNames } from '../../strings-costs';
import type { SourceRange, SymbolIndex } from '../index';
import { statementsIn } from '../tree';
import { slugId, slugOf } from '../values';
import type { IntentHandler } from './apply';
import { costsOf } from './costs-facts';
import {
	firstUsable,
	planCosts,
	type Account,
	type GlobalLine,
	type PlanCosts,
} from './costs-model';
import { foundAccounts, mustChoose, planLock, startOps } from './costs-read';
import { AMOUNT, lockRefusal } from './costs-write';
import { quoted } from './custom-text';
import {
	breakLength,
	fileText,
	indentUnit,
	insertStatement,
	isBreak,
	lineBreakNear,
	lineEnd,
	removeStatement,
	replaceSpan,
	trailingEnd,
} from './layout';
import { reading } from './opaque-body';
import { planSetProjectAttr } from './project';
import { fileOf } from './props';
import { checkSafeText } from './refuse';
import {
	isNoop,
	isRefused,
	noop,
	refused,
	type EditContext,
	type EditOp,
	type IntentOf,
	type IntentPlan,
	type Refused,
	type WorkspacePath,
} from './types';

const isBlankLine = (text: string, from: number): boolean =>
	text.slice(from, lineEnd(text, from)).trim() === '';

/** `text` after the project header, a blank line around it (module comment). */
function afterHeader(ctx: EditContext, text: string): EditOp[] | Refused {
	const path: WorkspacePath = ctx.ws.entry;
	const file = ctx.ws.files.get(path);
	const header = file && statementsIn(file.tree.topNode).find((s) => s.name === 'ProjectStatement');
	if (!file || !header) return refused('unsupported-form');
	const src = fileText(file);
	const eol = lineBreakNear(src, header.from);
	const body = text.replace(/\n/g, eol).replace(/\t/g, indentUnit(file));
	const point = (pos: number, before: string, after: string): EditOp[] => [
		{
			file: path,
			from: pos,
			to: pos,
			insert: before + body + after,
			element: { from: pos, to: pos },
			select: { from: before.length, to: before.length + body.length },
		},
	];
	const end = trailingEnd(file, header.to);
	if (end === null) return point(header.to, eol + eol, eol);
	const le = lineEnd(src, end);
	const n = breakLength(src, le);
	if (n === 0) return point(le, eol + eol, '');
	const next = le + n;
	const open = next < src.length && !isBlankLine(src, next);
	return point(next, eol, open ? eol + eol : eol);
}

const taken = (p: PlanCosts, more: ReadonlySet<string>) => (id: string) =>
	p.byId.has(id) || more.has(id);

/** The rate's own line rewritten, null when it says so already or there is none. */
function rewriteRate(ctx: EditContext, line: GlobalLine, rate: string): EditOp[] | Refused {
	if (!line.value) return refused('cost-form', [line.at]);
	if (Number(line.ids?.[0]) === Number(rate)) return [];
	const file = fileOf(ctx, line.value);
	return isRefused(file) ? file : reading([replaceSpan(file, line.value, rate)], [line.at]);
}

const rateLock = (p: PlanCosts): Refused | null => {
	const at = p.rates.map((r) => r.at);
	const lock = p.rates.length > 1 ? 'several' : (p.rates[0]?.lock ?? null);
	return lock ? lockRefusal(lock, at) : null;
};

interface Pair {
	readonly cost: Account;
	readonly revenue: Account;
}

/** The two accounts to use again; null for new ones. */
function pairOf(
	ctx: EditContext,
	p: PlanCosts,
	accounts: IntentOf<'setUpCosts'>['accounts'],
): Pair | null | Refused {
	if (accounts === 'new') return null;
	if (!accounts && mustChoose(ctx.ws, p))
		return refused(
			'costs-which',
			p.accounts.filter((a) => a.parent === null).map((a) => a.at),
		);
	const ids = accounts ?? foundAccounts(ctx.ws, p);
	if (!ids) return null;
	const [cost, revenue] = [p.byId.get(ids.cost), p.byId.get(ids.revenue)];
	if (!cost || !revenue) return refused('unknown-target');
	const wrong = [cost, revenue].filter((a) => a.parent !== null || !firstUsable(ctx.ws, p, a.id));
	if (wrong.length > 0 || cost === revenue)
		return refused(
			'invalid-value',
			(wrong.length > 0 ? wrong : [cost]).map((a) => a.at),
		);
	return { cost, revenue };
}

function planSetUp(ctx: EditContext, intent: IntentOf<'setUpCosts'>): IntentPlan {
	const p = planCosts(ctx.ws, ctx.index);
	if (p.on) return noop('already-set');
	const { rate, currency } = intent;
	if (rate !== null && !AMOUNT.test(rate)) return refused('invalid-value');
	const lock = planLock(p);
	if (lock)
		return lockRefusal(
			lock,
			p.balances.map((b) => b.at),
		);
	const pair = pairOf(ctx, p, intent.accounts);
	if (isRefused(pair)) return pair;
	const ops: EditOp[] = [];
	if (currency.trim() !== '') {
		const value = quoted(currency, []);
		const unsafe = checkSafeText(currency);
		if (unsafe) return unsafe;
		if (isRefused(value)) return value;
		const plan = planSetProjectAttr(ctx, { type: 'setProjectAttr', attr: 'currency', value });
		if (isRefused(plan)) return plan;
		if (!isNoop(plan)) ops.push(...plan);
	}

	const lines: string[] = [];
	const line = p.rates[0];
	if (rate !== null && line) {
		const again = rateLock(p) ?? rewriteRate(ctx, line, rate);
		if (isRefused(again)) return again;
		ops.push(...again);
	} else if (rate !== null) lines.push(`rate ${rate}`);

	let account: string;
	const old = p.balances[0];
	if (pair) {
		account = firstUsable(ctx.ws, p, pair.cost.id)?.id ?? pair.cost.id;
		if (lines.length > 0) {
			const top = afterHeader(ctx, lines.join('\n'));
			if (isRefused(top)) return top;
			ops.push(...top);
		}
		const text = `balance ${pair.cost.id} ${pair.revenue.id}`;
		const last =
			p.accounts.indexOf(pair.cost) > p.accounts.indexOf(pair.revenue) ? pair.cost : pair.revenue;
		const file = fileOf(ctx, last.outer);
		if (isRefused(file)) return file;
		const back = insertStatement(file, null, text, { after: last.outer });
		if (isRefused(back)) return back;
		ops.push(...back);
	} else {
		const ids = new Set<string>();
		const id = (name: string): string => {
			const x = slugId(name, taken(p, ids));
			ids.add(x);
			return x;
		};
		const n = costAccountNames;
		const [cost, labor, other, revenue] = [id(n.cost), id(n.labor), id(n.other), id(n.revenue)];
		account = labor;
		lines.push(
			`account ${cost} "${n.cost}" {`,
			`\taccount ${labor} "${n.labor}"`,
			`\taccount ${other} "${n.other}"`,
			'}',
			`account ${revenue} "${n.revenue}"`,
			`balance ${cost} ${revenue}`,
		);
		const block = afterHeader(ctx, lines.join('\n'));
		if (isRefused(block)) return block;
		ops.push(...block);
	}
	// `balance -` takes an earlier one back, so it goes.
	if (old) {
		const file = fileOf(ctx, old.at);
		if (isRefused(file)) return file;
		ops.push(...reading([removeStatement(file, old.at)], [old.at]));
	}
	const row = p.byId.get(account);
	for (const id of ctx.index.taskRoots) {
		const sym = ctx.index.tasks.get(id);
		if (row && sym && firstUsable(ctx.ws, p, row.top, sym.decl.header)?.id !== row.id) continue;
		ops.push(...(startOps(ctx, id, account) ?? []));
	}
	return ops;
}

function planTurnOff(ctx: EditContext): IntentPlan {
	const p = planCosts(ctx.ws, ctx.index);
	const lock = planLock(p);
	const at = p.balances.map((b) => b.at);
	if (lock) return lockRefusal(lock, at);
	const line = p.balances[0];
	if (!p.on || !line) return noop('not-present');
	const file = fileOf(ctx, line.at);
	return isRefused(file) ? file : reading([removeStatement(file, line.at)], at);
}

function planSetDefaultRate(ctx: EditContext, { rate }: IntentOf<'setDefaultRate'>): IntentPlan {
	const p = planCosts(ctx.ws, ctx.index);
	const line = p.rates[0];
	if (rate === null && !line) return noop('not-present');
	const locked = p.hiddenRate
		? lockRefusal(
				p.hiddenRate,
				p.rates.map((r) => r.at),
			)
		: rateLock(p);
	if (locked) return locked;
	if (rate !== null && !AMOUNT.test(rate)) return refused('invalid-value', line ? [line.at] : []);
	if (rate !== null) {
		if (!line) return afterHeader(ctx, `rate ${rate}`);
		const ops = rewriteRate(ctx, line, rate);
		return !isRefused(ops) && ops.length === 0 ? noop('already-set') : ops;
	}
	const file = line && fileOf(ctx, line.at);
	if (!line || !file || isRefused(file)) return refused('unknown-target');
	// With the blank line above it only where one follows, which is how it was written.
	const text = fileText(file);
	const end = lineEnd(text, line.at.to);
	const next = end + breakLength(text, end);
	const alone = next >= text.length || (isBreak(text[end]) && isBlankLine(text, next));
	return reading([removeStatement(file, line.at, { block: alone })], [line.at]);
}

/** Whether anything is charged to an account: a task, a person, or a macro that names it. */
function uses(ctx: EditContext, id: string): SourceRange[] {
	const word = new RegExp(`\\b${id}\\b`);
	const index: SymbolIndex = ctx.index;
	const text = (r: SourceRange): string =>
		ctx.ws.files.get(r.file)?.text.sliceString(r.from, r.to) ?? '';
	const costs = costsOf(ctx.ws, index);
	const at = [...index.tasks.values()].flatMap((t) =>
		costs.own(t).flatMap((s) => (s.what === 'set' && s.ids.includes(id) ? [s.at] : [])),
	);
	for (const r of index.resources.values())
		for (const a of r.attrs)
			if (a.keyword === 'chargeset' && word.test(text(a.statement))) at.push(a.statement);
	for (const defs of index.macros.values())
		for (const d of defs) if (d.words.has('chargeset') && word.test(d.text)) at.push(d.body);
	return at;
}

function planAddAccount(ctx: EditContext, intent: IntentOf<'addAccount'>): IntentPlan {
	const p = planCosts(ctx.ws, ctx.index);
	const parent = p.byId.get(intent.parent);
	if (!parent) return refused('unknown-target');
	const at = [parent.at];
	if (p.hidden) return lockRefusal(p.hidden, at);
	const unsafe = checkSafeText(intent.name, at);
	if (unsafe) return unsafe;
	const name = quoted(intent.name, at);
	if (isRefused(name)) return name;
	const used = taken(p, new Set());
	const id = intent.id ?? slugId(slugOf(intent.name) || 'account', used);
	if (!/^[A-Za-z_]\w*$/.test(id)) return refused('invalid-value', at);
	if (used(id)) return refused('id-collision', at);
	if (!parent.group) {
		const inUse = uses(ctx, parent.id);
		if (inUse.length > 0) return refused('account-in-use', inUse);
	}
	const file = fileOf(ctx, parent.at);
	if (isRefused(file)) return file;
	const last = p.accounts.filter(
		(a) =>
			a.parent === parent.id &&
			a.at.file === parent.at.file &&
			parent.at.from <= a.at.from &&
			a.at.to <= parent.at.to,
	);
	const after = last.at(-1)?.at;
	const text = `account ${id} ${name}`;
	const ops = insertStatement(file, parent.at, text, after ? { after } : 'end');
	return isRefused(ops) ? ops : reading(ops, [parent.outer]);
}

export const COST_PLAN_HANDLERS: {
	readonly setUpCosts: IntentHandler<'setUpCosts'>;
	readonly turnOffCosts: IntentHandler<'turnOffCosts'>;
	readonly setDefaultRate: IntentHandler<'setDefaultRate'>;
	readonly addAccount: IntentHandler<'addAccount'>;
} = {
	setUpCosts: { plan: planSetUp },
	turnOffCosts: { plan: planTurnOff },
	setDefaultRate: { plan: planSetDefaultRate },
	addAccount: { plan: planAddAccount },
};
