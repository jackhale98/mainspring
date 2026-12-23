// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The import's worker: a file with thousands of tasks is read and converted beside the page, not on it.
 * One request, one answer; the client (client.ts) ends it afterwards.
 */
import { convertProject } from './convert';
import { readProject } from './read';
import type { ImportAnswer, ImportRequest } from './types';

/** The worker scope's `postMessage`, which takes no target origin as a window's does. */
const post = globalThis.postMessage as (message: ImportAnswer) => void;

globalThis.addEventListener('message', ({ data }: MessageEvent<ImportRequest>) => {
	const read = readProject(new Uint8Array(data.bytes));
	post(read.ok ? { ok: true, plan: convertProject(read.project, data.zone) } : read);
});
