// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { MAX_SENDING, type DecodedFiles, type SyncBase } from '../storage/store-types';
import { fingerprint, recognise, remember, without } from './sending';

const read = (files: Record<string, string>, lossy: string[] = []): DecodedFiles => ({
	revision: 'r2',
	files: new Map(Object.entries(files)),
	lossy: new Set(lossy),
});
const base = (files: Record<string, string>, o: Partial<SyncBase> = {}): SyncBase => ({
	...read(files),
	revision: 'r1',
	kept: new Set(),
	summary: null,
	...o,
});
const sent = async (o: Record<string, string[]>) =>
	new Map(
		await Promise.all(
			Object.entries(o).map(async ([p, t]) => [p, await Promise.all(t.map(fingerprint))] as const),
		),
	);

describe('fingerprints of what is being sent (ADR-0028 #4)', () => {
	it('are the SHA-256 of the bytes', async () => {
		expect(await fingerprint('abc')).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);
	});

	it('keep every text sent, each once, the newest last, and at most the bound', async () => {
		let s = await remember(null, new Map([['a', '1']]), ['a']);
		s = await remember(s, new Map([['a', '2']]), ['a']);
		s = await remember(s, new Map([['a', '1']]), ['a']);
		expect(s.get('a')).toEqual([await fingerprint('2'), await fingerprint('1')]);
		for (let i = 0; i < MAX_SENDING + 5; i++)
			s = await remember(s, new Map([['a', `x${i}`]]), ['a']);
		expect(s.get('a')).toHaveLength(MAX_SENDING);
		expect(s.get('a')!.at(-1)).toBe(await fingerprint(`x${MAX_SENDING + 4}`));
	});

	it('know an older text that arrived, and make it the base of that file alone', async () => {
		const b = base({ a: '0', b: '0' }, { sending: await sent({ a: ['1', '2'], b: ['9'] }) });
		const n = (await recognise(b, read({ a: '1', b: '0' })))!;
		expect(Object.fromEntries(n.files)).toEqual({ a: '1', b: '0' });
		// b is as it was: its upload can still arrive.
		expect([...n.sending!.keys()]).toEqual(['b']);
		expect(n.revision).toBe('r1');
	});

	it("are over for a file that has someone else's text, so an old text is not taken for ours later", async () => {
		const b = base({ a: '0' }, { sending: await sent({ a: ['1'] }) });
		const n = (await recognise(b, read({ a: 'theirs' })))!;
		expect(n.sending).toBeNull();
		expect(n.files.get('a')).toBe('0');
		expect(await recognise(n, read({ a: '1' }))).toBeNull();
	});

	it('know a file we added, one we put back, and nothing with bytes that are not text', async () => {
		const s = await sent({ a: ['1'] });
		const added = (await recognise(base({}, { sending: s }), read({ a: '1' })))!;
		expect(added.files.get('a')).toBe('1');
		const kept = base({ a: '0' }, { kept: new Set(['a']), sending: s });
		expect((await recognise(kept, read({ a: '1' })))!.kept.size).toBe(0);
		const l = (await recognise(base({ a: '0' }, { sending: s }), read({ a: '1' }, ['a'])))!;
		expect(l.files.get('a')).toBe('0');
	});

	it('stay for an added file that is not there yet, and end for a deleted one', async () => {
		const s = await sent({ a: ['1'] });
		expect(await recognise(base({}, { sending: s }), read({}))).toBeNull();
		expect((await recognise(base({ a: '0' }, { sending: s }), read({})))!.sending).toBeNull();
	});

	it('answer null when there is nothing to know', async () => {
		expect(await recognise(base({ a: '0' }), read({ a: '1' }))).toBeNull();
		const s = await sent({ a: ['1'], b: ['2'] });
		expect([...without(s, ['a'])!.keys()]).toEqual(['b']);
		expect(without(s, ['a', 'b'])).toBeNull();
		expect(without(null, ['a'])).toBeNull();
	});
});
