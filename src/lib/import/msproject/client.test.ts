// SPDX-License-Identifier: GPL-2.0-or-later
// The page's side of the import: every way it can end, and that the worker is stopped each time.
import { expect, it, vi } from 'vitest';
import { importProject, MAX_BYTES, type ImportWorker } from './client';
import type { ImportAnswer, ImportRequest } from './types';

const zone = 'Europe/Berlin';
const file = { size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };

function rig(act: (say: (type: string, data?: ImportAnswer) => void) => void) {
	const listeners = new Map<string, (e: unknown) => void>();
	const sent: ImportRequest[] = [];
	const worker = {
		terminate: vi.fn(),
		addEventListener: (type: string, f: (e: unknown) => void) => void listeners.set(type, f),
		postMessage: (m: ImportRequest) => {
			sent.push(m);
			act((type, data) => listeners.get(type)?.({ data }));
		},
	};
	return { worker, sent, make: () => worker as unknown as ImportWorker };
}

it("sends the bytes and the zone, answers with the worker's answer, and ends the worker", async () => {
	const answer: ImportAnswer = { ok: false, reason: 'empty' };
	const { worker, sent, make } = rig((say) => say('message', answer));
	expect(await importProject(file, zone, new AbortController().signal, make)).toEqual(answer);
	expect(sent).toHaveLength(1);
	expect([...new Uint8Array(sent[0]!.bytes)]).toEqual([1, 2, 3]);
	expect(sent[0]!.zone).toBe(zone);
	expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('says that it failed when the worker stops or cannot start', async () => {
	const { signal } = new AbortController();
	const { worker, make } = rig((say) => say('error'));
	const failed = { ok: false, reason: 'failed' };
	expect(await importProject(file, zone, signal, make)).toEqual(failed);
	expect(worker.terminate).toHaveBeenCalledTimes(1);
	const none = (): never => {
		throw new Error('no worker');
	};
	expect(await importProject(file, zone, signal, none)).toEqual(failed);
});

it('answers nothing once it is stopped, and ends the worker', async () => {
	const stop = new AbortController();
	const { worker, make } = rig(() => stop.abort());
	expect(await importProject(file, zone, stop.signal, make)).toBeNull();
	expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('reads no file past the limit, and says when one cannot be read', async () => {
	const { signal } = new AbortController();
	const { sent, make } = rig(() => undefined);
	const big = { ...file, size: MAX_BYTES + 1 };
	expect(await importProject(big, zone, signal, make)).toEqual({ ok: false, reason: 'too-large' });
	const gone = { size: 3, arrayBuffer: () => Promise.reject(new Error('gone')) };
	expect(await importProject(gone, zone, signal, make)).toEqual({
		ok: false,
		reason: 'unreadable',
	});
	expect(sent).toHaveLength(0);
});
