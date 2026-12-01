// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The engine Web Worker entry (phase-0 spec 3.2). It fetches `<base>engine/manifest.json` and the
 * hashed assets it names, boots TaskJuggler on ruby.wasm (runtime.ts) and answers the client's
 * messages one at a time (dispatch.ts). transport.ts starts it as a module worker. `<base>` is the
 * site's base path, "/" unless the build sets MAINSPRING_BASE (engine-url.ts, ADR-0006).
 *
 * manifest.json is revalidated on every boot; the hashed assets never change under their names,
 * so the HTTP cache or the service worker (src/pwa/sw.ts) may serve them. A served copy that fails
 * the check (manifest.ts) makes the boot fetch the files once more with `cache: 'reload'` and
 * `?recheck` (engine-url.ts), which the service worker answers from the network and stores again
 * (phase-4.md 9.1). The manifest is asked
 * for with this build's id (`?build=`), so the service worker never gives it another build's engine.
 */
import { startDispatcher } from './dispatch.ts';
import { BUILD } from '../lib/app/build';
import { engineAssetUrl, engineDirUrl, engineManifestUrl } from './engine-url.ts';
import { isAssetCheckFailure } from './manifest.ts';
import type { FromWorker } from './protocol';
import { bootEngine } from './runtime.ts';

/** The parts of DedicatedWorkerGlobalScope used here (the project's TS lib is DOM, not WebWorker). */
interface WorkerScope {
	readonly location: { readonly href: string };
	postMessage(message: FromWorker): void;
	addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
}

const scope = self as unknown as WorkerScope;
const engineDir = engineDirUrl(import.meta.env.BASE_URL, scope.location.href);

async function fetchResponse(path: string, again = false): Promise<Response> {
	// The manifest names this page's build: the service worker answers with that build's engine.
	const url =
		path === 'manifest.json'
			? engineManifestUrl(engineDir, BUILD.id)
			: engineAssetUrl(engineDir, path, again);
	const response = await fetch(url, {
		cache: again ? 'reload' : path === 'manifest.json' ? 'no-cache' : 'default',
	});
	if (!response.ok) throw new Error(`HTTP ${response.status} for ${response.url}`);
	return response;
}

async function fetchAsset(path: string, again = false): Promise<Uint8Array> {
	return new Uint8Array(await (await fetchResponse(path, again)).arrayBuffer());
}

const log = (stream: string, line: string): void => console.debug(`[engine ${stream}] ${line}`);

/** Boots from the caches (`again`: past them); its timings go to the console for measurement. */
const boot = (again: boolean) =>
	bootEngine({
		load: (p) => fetchAsset(p, again),
		fetchWasm: (p) => fetchResponse(p, again),
		log,
	}).then((engine) => {
		// `endedAt`: the epoch ms the boot ended, so a page can place it on its own clock.
		const endedAt = performance.timeOrigin + performance.now();
		console.debug(`[engine] boot ${JSON.stringify({ ...engine.bootTimings, endedAt })}`);
		return engine;
	});

const handle = startDispatcher(
	() =>
		boot(false).catch((error: unknown) => {
			if (!isAssetCheckFailure(error)) throw error;
			console.debug(`[engine] ${String(error)}: fetching the engine files again`);
			return boot(true);
		}),
	(message) => scope.postMessage(message),
);
scope.addEventListener('message', (event) => handle(event.data));
