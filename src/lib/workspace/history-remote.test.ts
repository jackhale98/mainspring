// SPDX-License-Identifier: GPL-2.0-or-later
// Undo in a plan that others change too (history-remote.ts): fixed cases, then two random ones. In the
// first, two people write in lines that are never the same text twice, so it is known what every line must
// say once one of them has undone everything: what the other wrote last, or what it said at first. The
// second does it with the edit API's own edits on a plan in three files.
import '../tjp/edit/file-move';
import { Transaction } from '@codemirror/state';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { changeSetOf, syntaxIssues } from '../tjp/document';
import type { EditIntent } from '../tjp/edit/types';
import { createHistory, type WorkspaceHistory } from './history';
import { othersChanged, smallChanges } from './history-remote';
import { FILES, intent, plan, seedWorkspace, type } from './testing/history-fixture';
import type { Workspace } from './workspace';

/** A colleague's text of some files, taken in as the sync does: one span a file, past the history. */
function theirs(ws: Workspace, h: WorkspaceHistory, texts: Readonly<Record<string, string>>): void {
	const before = ws.snapshot();
	const changes: Record<string, ReturnType<typeof changeSetOf>> = {};
	const base: Record<string, number> = {};
	for (const [path, want] of Object.entries(texts)) {
		const f = before.files.get(path);
		if (!f) throw new Error(path);
		changes[path] = changeSetOf({ from: 0, to: f.text.length, insert: want }, f.text.length);
		base[path] = f.version;
	}
	const r = ws.apply(
		{ id: 'sync', intent: { type: 'sync' }, base, changes },
		{ origin: 'intent', annotations: [Transaction.addToHistory.of(false)] },
	);
	expect(r).not.toBe('stale');
	othersChanged(h, before, ws.snapshot());
}

const text = (ws: Workspace, path = 'plan.tjp'): string => ws.texts()[path] ?? '';
const one = (doc: string) => {
	const ws = seedWorkspace({ 'plan.tjp': doc });
	return { ws, h: createHistory(ws) };
};
/** Replaces `was` with `now`, as typing that is a step of its own. */
let clock = 0;
function swap(ws: Workspace, was: string, now: string, path = 'plan.tjp'): void {
	const at = text(ws, path).indexOf(was);
	if (at < 0) throw new Error(`no ${was}`);
	type(ws, path, at, now, { to: at + was.length, time: (clock += 5000) });
}
const undoAll = (h: WorkspaceHistory): number => {
	let n = 0;
	for (; h.canUndo; n++) expect(h.undo().status).toBe('done');
	return n;
};

describe('undo with a colleague in the same plan', () => {
	it('takes back my change and keeps theirs, and redo brings mine back', () => {
		const { ws, h } = one('a 1\nb 2\nc 3\n');
		swap(ws, 'b 2', 'b 20');
		theirs(ws, h, { 'plan.tjp': 'new\na 1\nb 20\nc 30\n' });
		expect(h.undoItems()).toHaveLength(1);
		h.undo();
		expect(text(ws)).toBe('new\na 1\nb 2\nc 30\n');
		theirs(ws, h, { 'plan.tjp': 'new\na 10\nb 2\nc 30\n' });
		h.redo();
		expect(text(ws)).toBe('new\na 10\nb 20\nc 30\n');
		h.undo();
		expect(text(ws)).toBe('new\na 10\nb 2\nc 30\n');
	});

	it('drops the steps they wrote over, not the others', () => {
		const { ws, h } = one('a 1\nb 2\nc 3\n');
		swap(ws, 'b 2', 'b 20');
		swap(ws, 'c 3', 'c 30');
		swap(ws, 'b 20', 'b 200');
		theirs(ws, h, { 'plan.tjp': 'a 1\nb 7\nc 30\n' });
		expect(undoAll(h)).toBe(1);
		expect(text(ws)).toBe('a 1\nb 7\nc 3\n');
		h.redo();
		expect(text(ws)).toBe('a 1\nb 7\nc 30\n');
	});

	it.each([
		['of another length', '100d'],
		['of the same length', '9d'],
	])(
		'a step below a dropped one starts from its own text: an edit %s above it',
		(_what, effort) => {
			const task = (n: string) => `task ${n} "${n}" {\n  effort 1d\n}\n`;
			const files = {
				'plan.tjp': 'project p "P" 2026-01-05 +2m\ninclude "x.tji"\ninclude "y.tji"\n',
				'x.tji': task('x1') + task('x2') + task('x3'),
				'y.tji': task('y1'),
			};
			const ws = seedWorkspace(files);
			const h = createHistory(ws);
			intent(ws, { type: 'setAttr', task: 'x1', attr: 'effort', value: '5d' });
			intent(ws, { type: 'moveToFile', kind: 'task', id: 'x2', file: 'y.tji' });
			intent(ws, { type: 'setAttr', task: 'x3', attr: 'effort', value: effort });
			// The colleague changes the task that was moved: the move cannot be undone, the rest can.
			const y = text(ws, 'y.tji');
			const at = y.indexOf('task x2');
			theirs(ws, h, { 'y.tji': y.slice(0, at) + y.slice(at).replace('1d', '7d') });
			expect(undoAll(h)).toBe(2);
			expect(text(ws, 'x.tji')).toBe(task('x1') + task('x3'));
			expect(text(ws, 'y.tji')).toContain('effort 7d');
		},
	);

	it('ends redo at the first step they wrote over', () => {
		const { ws, h } = one('a 1\nb 2\nc 3\n');
		swap(ws, 'a 1', 'a 10');
		swap(ws, 'b 2', 'b 20');
		swap(ws, 'c 3', 'c 30');
		h.rewind(3);
		theirs(ws, h, { 'plan.tjp': 'a 1\nb 7\nc 3\n' });
		h.redo();
		expect(text(ws)).toBe('a 10\nb 7\nc 3\n');
		// "c 30" could be done, but was made on a text with "b 20".
		expect(h.canRedo).toBe(false);
		h.undo();
		expect(text(ws)).toBe('a 1\nb 7\nc 3\n');
	});

	it('lets go of steps that do not fit the text, and does not map them', () => {
		const { ws, h } = one('a 1\nb 2\nc 3\n');
		swap(ws, 'a 1', 'a 10');
		// Past the history, and nobody told it.
		const f = ws.snapshot().files.get('plan.tjp')!;
		ws.apply(
			{
				id: 'x',
				intent: { type: 'sync' },
				base: { 'plan.tjp': f.version },
				changes: { 'plan.tjp': changeSetOf({ from: 0, insert: '# x\n' }, f.text.length) },
			},
			{ origin: 'intent', annotations: [Transaction.addToHistory.of(false)] },
		);
		swap(ws, 'b 2', 'b 20');
		theirs(ws, h, { 'plan.tjp': '# x\na 10\nb 20\nc 30\n' });
		expect(undoAll(h)).toBe(1);
		expect(text(ws)).toBe('# x\na 10\nb 2\nc 30\n');
	});

	it('never makes a value of half of mine and half of theirs', () => {
		const { ws, h } = one('effort 15d\n');
		const at = text(ws).indexOf('1');
		type(ws, 'plan.tjp', at, '2', { to: at + 1 });
		theirs(ws, h, { 'plan.tjp': 'effort 26d\n' });
		expect(h.canUndo).toBe(false);
	});

	it('undoes a line of mine beside a line of theirs', () => {
		const { ws, h } = one('{\n\ta\n}\n');
		swap(ws, '\ta', '\ta\n\tmine');
		theirs(ws, h, { 'plan.tjp': '{\n\ta\n\tmine\n\ttheirs\n}\n' });
		h.undo();
		expect(text(ws)).toBe('{\n\ta\n\ttheirs\n}\n');
	});

	it('puts back what I deleted; a step they deleted the text of is gone', () => {
		const { ws, h } = one('a\nb\nc\nd\n');
		swap(ws, 'b\n', '');
		swap(ws, 'd', 'dd');
		theirs(ws, h, { 'plan.tjp': 'a\nc\n' });
		expect(undoAll(h)).toBe(1);
		expect(text(ws)).toBe('a\nb\nc\n');
	});

	it('drops a step of two files when they touched one of them', () => {
		const ws = seedWorkspace();
		const h = createHistory(ws);
		intent(ws, { type: 'setAttr', task: 'top', attr: 'effort', value: '9d' });
		const moved = intent(ws, { type: 'moveTask', task: 'top', parent: 'a', index: 0 });
		expect(Object.keys(moved?.changes ?? {}).sort()).toEqual(['a.tji', 'plan.tjp']);
		const mine = text(ws, 'a.tji');
		theirs(ws, h, { 'a.tji': mine.replace('9d', '4d') });
		// The effort is the text that was moved, so that step goes too.
		expect(h.canUndo).toBe(false);
		expect(text(ws, 'a.tji')).toBe(mine.replace('9d', '4d'));
	});

	it('leaves the steps alone when they changed another file', () => {
		const ws = seedWorkspace();
		const h = createHistory(ws);
		intent(ws, { type: 'setAttr', task: 'top', attr: 'effort', value: '9d' });
		theirs(ws, h, { 'b.tji': `${FILES['b.tji']}# theirs\n` });
		expect(h.undo().status).toBe('done');
		expect(ws.texts()).toEqual({ ...FILES, 'b.tji': `${FILES['b.tji']}# theirs\n` });
	});

	it('finds small changes, and gives back the text exactly', () => {
		const cs = smallChanges('a 1\nb 2\nc 3\n', 'a 1\nb 9\nx\nc 3\nd');
		const at: number[][] = [];
		cs.iterChangedRanges((from, to) => at.push([from, to]));
		expect(at).toEqual([
			[6, 7],
			[12, 12],
		]);
		const word = fc.constantFrom('a', 'b', 'b\r', '', '}', 'x y');
		const doc = fc.array(word, { maxLength: 12 }).map((l) => l.join('\n'));
		fc.assert(
			fc.property(doc, doc, (a, b) => {
				const { ws } = one(a);
				const f = ws.snapshot().files.get('plan.tjp');
				expect(f && smallChanges(a, b).apply(f.text).toString()).toBe(b);
			}),
		);
	});
});

type Op = { who: 'me' | 'them'; k: 'set' | 'add' | 'del' | 'undo' | 'redo'; n: number };
const op: fc.Arbitrary<Op> = fc.record({
	who: fc.constantFrom('me' as const, 'them' as const),
	k: fc.constantFrom('set', 'set', 'add', 'del', 'undo', 'redo'),
	n: fc.nat({ max: 99 }),
});
const runs = Number(process.env['FC_RUNS'] ?? 400);

describe('undo with a colleague, at random', () => {
	it('undoing everything leaves what they wrote last, or what was there', () => {
		let dropped = 0;
		fc.assert(
			fc.property(fc.array(op, { minLength: 4, maxLength: 40 }), (ops) => {
				const first = Array.from({ length: 6 }, (_, i) => [`L${i}`, 'v0'] as const);
				const doc = (l: Iterable<readonly [string, string]>) =>
					[...l].map(([id, v]) => `${id} ${v}\n`).join('');
				const { ws, h } = one(doc(first));
				/** What a line says when only the colleague had written; undefined is no line. */
				const last = new Map<string, string>(first);
				let id = 100;
				const lines = () =>
					text(ws)
						.split('\n')
						.slice(0, -1)
						.map((l) => l.split(' ') as [string, string]);
				for (const o of ops) {
					const now = lines();
					if (o.k === 'undo' || o.k === 'redo') {
						if (o.who === 'me') expect(h[o.k]().status).not.toBe('diverged');
						continue;
					}
					const i = o.n % Math.max(1, now.length);
					const next = now.map((l): [string, string] => [...l]);
					if (o.k === 'add') next.splice(i, 0, [`L${id++}`, `${o.who}${o.n}`]);
					else if (!now[i]) continue;
					else if (o.k === 'del') next.splice(i, 1);
					else next[i]![1] = `${o.who}${id++}`;
					if (o.who === 'them') {
						const was = new Map(now);
						const is = new Map(next);
						for (const [l, v] of is) if (was.get(l) !== v) last.set(l, v);
						for (const l of was.keys()) if (!is.has(l)) last.delete(l);
						theirs(ws, h, { 'plan.tjp': doc(next) });
					} else {
						const cs = smallChanges(text(ws), doc(next));
						cs.iterChanges((from, to, _a, _b, ins) =>
							type(ws, 'plan.tjp', from, ins.toString(), { to, time: (clock += 5000) }),
						);
					}
				}
				const end = text(ws);
				const n = undoAll(h);
				expect(new Map(lines())).toEqual(last);
				for (let i = 0; i < n; i++) expect(h.redo().status).toBe('done');
				expect(text(ws)).toBe(end);
				dropped += ops.filter((o) => o.who === 'me').length > n ? 1 : 0;
			}),
			{ numRuns: runs },
		);
		expect(dropped).toBeGreaterThan(runs / 10);
	});

	it('keeps every edit of theirs in a plan, and the text whole', () => {
		const tasks = ['top', 'a', 'a.a1', 'a.a2', 'b', 'new', 'top.new'];
		const edit = fc.record({
			who: fc.constantFrom('me' as const, 'them' as const),
			kind: fc.nat({ max: 5 }),
			t: fc.nat({ max: tasks.length - 1 }),
			p: fc.nat({ max: tasks.length }),
		});
		let kept = 0;
		fc.assert(
			fc.property(fc.array(edit, { minLength: 3, maxLength: 14 }), (edits) => {
				const ws = seedWorkspace();
				const h = createHistory(ws);
				/** Notes only the colleague wrote, by task. */
				const notes = new Map<string, string>();
				let n = 0;
				for (const e of edits) {
					const task = tasks[e.t]!;
					n++;
					let i: EditIntent;
					if (e.kind === 0) i = { type: 'setAttr', task, attr: 'note', value: `"${e.who}-${n}"` };
					else if (e.kind === 1) i = { type: 'setAttr', task, attr: 'effort', value: `${n}d` };
					else if (e.kind === 2) i = { type: 'renameTask', task, name: `N${n}` };
					else if (e.kind === 3) {
						i = { type: 'moveTask', task, parent: tasks[e.p] ?? null, index: 0 };
					} else if (e.kind === 4) i = { type: 'deleteTask', task };
					else i = { type: 'setAttr', task, attr: 'priority', value: String(n) };
					if (e.who === 'me') {
						intent(ws, i);
						if (e.kind === 0 || e.kind === 4) notes.clear();
						continue;
					}
					const made = plan(ws, i);
					if (!made) continue;
					const texts: Record<string, string> = {};
					for (const [path, cs] of Object.entries(made.changes)) {
						const f = ws.snapshot().files.get(path);
						if (f) texts[path] = cs.apply(f.text).toString();
					}
					theirs(ws, h, texts);
					if (e.kind === 4) notes.clear();
					if (e.kind === 0) notes.set(task, `them-${n}`);
				}
				const end = ws.texts();
				let steps = 0;
				while (h.canUndo) {
					expect(h.undo().status).toBe('done');
					steps++;
					for (const f of ws.snapshot().files.values())
						expect([f.path, syntaxIssues(f.tree, f.text)]).toEqual([f.path, []]);
				}
				const all = Object.values(ws.texts()).join('\n');
				for (const v of notes.values()) {
					expect(all).toContain(`"${v}"`);
					kept++;
				}
				for (let i = 0; i < steps; i++) expect(h.redo().status).toBe('done');
				expect(ws.texts()).toEqual(end);
			}),
			{ numRuns: runs / 2 },
		);
		expect(kept).toBeGreaterThan(runs / 100);
	});
});
