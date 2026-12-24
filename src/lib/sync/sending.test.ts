// SPDX-License-Identifier: GPL-2.0-or-later
// What this device sent is known again when it is read back (sending.ts), also under what others typed.
import { describe, expect, it } from 'vitest';
import { MAX_SENDING, type DecodedFiles, type SyncBase } from '../storage/store-types';
import { createWorkspace } from '../workspace/workspace';
import { mergeFile } from './merge';
import { recognise, remember, unsent, without, type MergeOne } from './sending';

const read = (files: Record<string, string>): DecodedFiles => ({
	revision: 'r2',
	files: new Map(Object.entries(files)),
	lossy: new Set(),
});
const base = (files: Record<string, string>, o: Partial<SyncBase> = {}): SyncBase => ({
	...read(files),
	revision: 'r1',
	kept: new Set(),
	summary: null,
	...o,
});
const sent = (o: Record<string, string[]>) => new Map(Object.entries(o));
const { includes, files } = createWorkspace({
	entry: 'plan.tjp',
	files: { 'plan.tjp': '' },
}).snapshot();
const merge: MergeOne = (p, b, o, t) => Promise.resolve(mergeFile(p, b, o, t, { includes, files }));
const know = (b: SyncBase, theirs: DecodedFiles, ours: Record<string, string> = {}) =>
	recognise(b, new Map(Object.entries(ours)), theirs, merge);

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

describe('what was read, compared with them', () => {
	it('an older text that arrived is the base of that file alone', async () => {
		const b = base({ a: '0', b: '0' }, { sending: sent({ a: ['1', '2'], b: ['9'] }) });
		const n = (await know(b, read({ a: '1', b: '0' })))!;
		expect(Object.fromEntries(n.files)).toEqual({ a: '1', b: '0' });
		// b is as it was: its upload can still arrive.
		expect([...n.sending!.keys()]).toEqual(['b']);
		expect(n.revision).toBe('r1');
	});

	it('a text that someone built on arrived too: it is the base, not what he made of it', async () => {
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 2)] }) });
		const n = (await know(b, read({ [A]: T(5, 7, '# note\n') }), { [A]: T(6, 2) }))!;
		expect(n.files.get(A)).toBe(T(5, 2));
		expect(n.sending).toBeNull();
	});

	it('one that is not in theirs did not arrive, and is not taken for ours later', async () => {
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 2)] }) });
		const n = (await know(b, read({ [A]: T(1, 7) }), { [A]: T(5, 2) }))!;
		expect(n.files.get(A)).toBe(T(1, 2));
		expect(n.sending).toBeNull();
		expect(await know(n, read({ [A]: T(5, 2) }))).toBeNull();
	});

	it('where someone typed over one of our changes, the others arrived, and that one is asked about', async () => {
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3)] }) });
		const theirs = read({ [A]: T(5, 9) });
		// Still as we sent it, or typed on: he may have typed over the 2, so our 3 is in conflict.
		for (const ours of [T(5, 3), T(6, 3), T(5, 4)])
			expect((await know(b, theirs, { [A]: ours }))!.files.get(A)).toBe(T(5, 2));
		// Taken back here: he may have typed over the 3, so our 2 is.
		expect((await know(b, theirs, { [A]: T(5, 2) }))!.files.get(A)).toBe(T(5, 3));
	});

	it('each place is asked about on its own, also over an older text that is all there', async () => {
		// Both were typed over; the t was taken back here.
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3)] }) });
		const n = (await know(b, read({ [A]: T(8, 9) }), { [A]: T(5, 2) }))!;
		expect(n.files.get(A)).toBe(T(1, 3));
		// The first was cut off, the second arrived and its x was typed over; x was taken back here.
		const two = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(1, 3), T(5, 3)] }) });
		const m = (await know(two, read({ [A]: T(8, 3) }), { [A]: T(1, 3) }))!;
		expect(m.files.get(A)).toBe(T(5, 3));
	});

	it('of two texts the one counts of which more arrived, not the newer one', async () => {
		// The 5 and the 3 arrived, then someone typed over the 3. The 6 was cut off.
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3), T(6, 3)] }) });
		const n = (await know(b, read({ [A]: T(5, 9) }), { [A]: T(6, 3) }))!;
		expect(n.files.get(A)).toBe(T(5, 2));
	});

	it('a newer text that is all there does not hide the one that arrived', async () => {
		// The 5 arrived and was taken back; the save of that was cut off. He built on the 5.
		const b = base({ [A]: T(1, 2) }, { sending: sent({ [A]: [T(5, 3), T(1, 3)] }) });
		const n = (await know(b, read({ [A]: T(5, 3, '# note\n') }), { [A]: T(1, 3) }))!;
		expect(n.files.get(A)).toBe(T(5, 3));
	});

	it('a file we added, and one we put back', async () => {
		const added = (await know(base({}, { sending: sent({ a: ['1'] }) }), read({ a: '1' })))!;
		expect(added.files.get('a')).toBe('1');
		const kept = base({ a: '0' }, { kept: new Set(['a']), sending: sent({ a: ['1'] }) });
		expect((await know(kept, read({ a: '1' })))!.kept.size).toBe(0);
	});

	it('they stay for an added file that is not there yet, and end for a deleted one', async () => {
		const s = sent({ a: ['1'] });
		expect(await know(base({}, { sending: s }), read({}))).toBeNull();
		expect((await know(base({ a: '0' }, { sending: s }), read({})))!.sending).toBeNull();
	});

	it('nothing was sent: nothing to know', async () => {
		expect(await know(base({ a: '0' }), read({ a: '1' }))).toBeNull();
	});
});
