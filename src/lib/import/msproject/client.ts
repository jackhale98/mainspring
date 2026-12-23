// SPDX-License-Identifier: GPL-2.0-or-later
/** Reads a Microsoft Project file in a worker of its own (import-worker.ts). Never rejects. */
import type { ImportAnswer, ImportFailure, ImportRequest, Imported } from './types';

/** Past this a file is not read: the text of it alone would fill a phone's memory. */
export const MAX_BYTES = 100_000_000;

/** The part of `Worker` that is used, so that a test can give its own. */
export interface ImportWorker {
	postMessage(message: ImportRequest, transfer: Transferable[]): void;
	terminate(): void;
	addEventListener(type: 'message', listener: (event: MessageEvent<ImportAnswer>) => void): void;
	addEventListener(type: 'error' | 'messageerror', listener: (event: Event) => void): void;
}

const start = (): ImportWorker =>
	new Worker(new URL('./import-worker.ts', import.meta.url), { type: 'module' });

export type ImportResult =
	| { readonly ok: true; readonly plan: Imported }
	| { readonly ok: false; readonly reason: ImportFailure };

export interface ImportSource {
	readonly size: number;
	arrayBuffer(): Promise<ArrayBuffer>;
}

/** Null when `signal` aborts. */
export async function importProject(
	file: ImportSource,
	zone: string | null,
	signal: AbortSignal,
	worker: () => ImportWorker = start,
): Promise<ImportResult | null> {
	if (file.size > MAX_BYTES) return { ok: false, reason: 'too-large' };
	let bytes: ArrayBuffer;
	try {
		bytes = await file.arrayBuffer();
	} catch {
		return signal.aborted ? null : { ok: false, reason: 'unreadable' };
	}
	if (signal.aborted) return null;
	return new Promise((resolve) => {
		let w: ImportWorker;
		const end = (r: ImportResult | null): void => {
			signal.removeEventListener('abort', stop);
			w?.terminate();
			resolve(r);
		};
		const stop = (): void => end(null);
		const fail = (): void => end({ ok: false, reason: 'failed' });
		try {
			w = worker();
			signal.addEventListener('abort', stop, { once: true });
			w.addEventListener('message', (e) => end(e.data));
			w.addEventListener('error', fail);
			w.addEventListener('messageerror', fail);
			w.postMessage({ bytes, zone }, [bytes]);
		} catch {
			fail();
		}
	});
}
