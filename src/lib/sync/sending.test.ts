// SPDX-License-Identifier: GPL-2.0-or-later
// What this device sent is known again when the plan is read (sending.ts): by the service's history, and
// without one only where nothing of it is missing.
import { describe, expect, it } from 'vitest';
import { MAX_SENDING, type SyncBase } from '../storage/store-types';
import { createWorkspace } from '../workspace/workspace';
import { mergeFile } from './merge';
import { recognise, remember, unsent, without } from './sending';

const map = (files: Record<string, string>) => new Map(Object.entries(files));
const base = (files: Record<string, string>, o: Partial<SyncBase> = {}): SyncBase => ({
	revision: 'r1',
	files: map(files),
	lossy: new Set(),
	kept: new Set(),
	summary: null,
	...o,
});
const sent = (o: Record<string, string[]>) => new Map(Object.entries(o));
const { includes, files } = createWorkspace({
	entry: 'plan.tjp',
	files: { 'plan.tjp': '' },
}).snapshot();
/** `held`: the texts each file had since the base, the last one last; null: no history. */
async function know(
	b: SyncBase,
	theirs: Record<string, string>,
	held: Record<string, string[]> | null = {},
) {
	const asked: string[] = [];
	const next = await recognise(b, map(theirs), {
		held: (p, texts) => {
			asked.push(p);
			if (!held) return Promise.resolve(undefined);
			const last = held[p]?.findLast((t) => texts.includes(t));
			return Promise.resolve(last === undefined ? null : texts.lastIndexOf(last));
		},
		merge: (p, was, o, t) => Promise.resolve(mergeFile(p, was, o, t, { includes, files })),
	});
	return { next, asked };
}

/** A plan with two tasks, `x` and `t`, and lines at its end. */
const T = (x: number, t: number, more = '') =>
	`project d "D" 2027-01-04 +3m\nresource dev "Dev"\n` +
	`task x "x" {\n  effort ${x}d\n  allocate dev\n}\ntask t "t" {\n  effort ${t}d\n  allocate dev\n}\n${more}`;
const A = 'plan.tjp';

describe('the texts that are being sent (ADR-0028 #4)', () => {
	it('keep every text, each once, the newest last, and at most the bound', () => {
		let s = remember(null, new Map([['a', '1']]), ['a']);
		s = remember(s, new Map([['a', '2']]), ['a']);
		s = remember(s, new Map([['a', '1']]), ['a']);
		expect(s.get('a')).toEqual(['2', '1']);
		for (let i = 0; i < MAX_SENDING + 5; i++) s = remember(s, new Map([['a', `x${i}`]]), ['a']);
		expect(s.get('a')).toHaveLength(MAX_SENDING);
		expect(s.get('a')!.at(-1)).toBe(`x${MAX_SENDING + 4}`);
	});

	it('are as before for a file that did not go out, and over for one that was written', () => {
		const before = sent({ a: ['1'] });
		const now = remember(before, new Map(Object.entries({ a: '2', b: '9' })), ['a', 'b']);
		expect(unsent(now, before, ['a', 'b'])).toEqual(before);
		expect(unsent(now, null, ['a', 'b'])).toBeNull();
		expect([...without(now, ['a'])!.keys()]).toEqual(['b']);
		expect(without(now, ['a', 'b'])).toBeNull();
		expect(without(null, ['a'])).toBeNull();
	});
});

describe('what arrived, as the history says', () => {
	const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3), T(6, 3)] }) });

	it('is not asked for a text that was read as it was sent', async () => {
		for (const text of [T(5, 3), T(6, 3)]) {
			const { next, asked } = await know(b, { [A]: text });
			expect(next!.files.get(A)).toBe(text);
			expect(next!.sending).toBeNull();
			expect(asked).toEqual([]);
		}
	});

	it('is the base whole, whatever others made of it: typed over, taken back, moved', async () => {
		for (const theirs of [T(5, 9), T(5, 2), T(1, 9), T(8, 9, '# note\n'), 'include "x.tji"\n']) {
			const { next, asked } = await know(b, { [A]: theirs }, { [A]: [T(5, 3), theirs] });
			expect(next!.files.get(A)).toBe(T(5, 3));
			expect(next!.sending).toBeNull();
			expect(asked).toEqual([A]);
		}
	});

	it('is the base also when someone put back the text from before it', async () => {
		const { next } = await know(b, { [A]: T(1, 2) }, { [A]: [T(6, 3), T(1, 2)] });
		expect(next!.files.get(A)).toBe(T(6, 3));
	});

	it('nothing: the base stays, and only a file that is as it was can still get an upload', async () => {
		const moved = await know(b, { [A]: T(6, 3, '# note\n') });
		expect(moved.next!.files.get(A)).toBe(T(1, 2));
		expect(moved.next!.sending).toBeNull();
		expect((await know(b, { [A]: T(1, 2) })).next).toBeNull();
	});

	it('is asked file by file, and not about files that were not sent', async () => {
		const two = base({ a: '0', b: '0', c: '0' }, { sending: sent({ a: ['1', '2'], b: ['9'] }) });
		const { next, asked } = await know(two, { a: '3', b: '0', c: '4' }, { a: ['1', '3'] });
		expect(Object.fromEntries(next!.files)).toEqual({ a: '1', b: '0', c: '0' });
		expect([...next!.sending!.keys()]).toEqual(['b']);
		expect(next!.revision).toBe('r1');
		expect(asked).toEqual(['a', 'b']);
	});

	it('a file we added: there, on its way, or there and deleted again', async () => {
		const added = base({}, { sending: sent({ a: ['1'] }) });
		expect((await know(added, { a: '1' })).next!.files.get('a')).toBe('1');
		expect((await know(added, {})).next).toBeNull();
		expect((await know(added, {}, { a: ['1'] })).next!.files.get('a')).toBe('1');
	});

	it('a file that is missing or empty there keeps its texts: one that puts it back can arrive', async () => {
		const s = { sending: sent({ a: ['1', '2'] }) };
		for (const theirs of [{}, { a: '' }] as Array<Record<string, string>>) {
			expect((await know(base({ a: '0' }, s), theirs)).next).toBeNull();
			const { next } = await know(base({ a: '0' }, s), theirs, { a: ['1'] });
			expect([next!.files.get('a'), next!.sending!.get('a')]).toEqual(['1', ['1', '2']]);
			expect((await know(next!, theirs, { a: ['1'] })).next).toBeNull();
			expect((await know(next!, { a: '2' })).next!.sending).toBeNull();
		}
		const kept = base({ a: '0' }, { ...s, kept: new Set(['a']) });
		expect((await know(kept, { a: '1' })).next!.kept.size).toBe(0);
		expect((await know(kept, {})).next).toBeNull();
	});

	it('nothing was sent: nothing is asked', async () => {
		expect(await know(base({ a: '0' }), { a: '1' })).toEqual({ next: null, asked: [] });
	});
});

describe('what arrived, when no history says it', () => {
	const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3), T(1, 3)] }) });

	it('a text of which nothing is missing counts, the newest first', async () => {
		const one = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 2)] }) });
		expect((await know(one, { [A]: T(5, 7, '# note\n') }, null)).next!.files.get(A)).toBe(T(5, 2));
		expect((await know(b, { [A]: T(5, 3, '# note\n') }, null)).next!.files.get(A)).toBe(T(1, 3));
		// As it was sent: that one, though a newer one is all there too.
		expect((await know(b, { [A]: T(5, 3) }, null)).next!.files.get(A)).toBe(T(5, 3));
	});

	it('else the base stays: a doubt is a question', async () => {
		for (const theirs of [T(5, 9), T(8, 9)]) {
			const { next } = await know(b, { [A]: theirs }, null);
			expect(next!.files.get(A)).toBe(T(1, 2));
			expect(next!.sending).toBeNull();
		}
	});

	it('a file that is as it was, or not there, can still get its upload', async () => {
		expect((await know(b, { [A]: T(1, 2) }, null)).next).toBeNull();
		expect((await know(base({}, { sending: sent({ a: ['1'] }) }), {}, null)).next).toBeNull();
	});
});
