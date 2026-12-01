// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Where the worker finds the engine assets: `<base>engine/` on the page's origin (ADR-0006). The
 * base is the site's base path, `import.meta.env.BASE_URL`: "/" by default and "/mainspring/" in
 * the GitHub Pages preview. Vite writes it into the worker bundle at build time, which also holds
 * under `astro dev`, where the worker is served from its source path rather than from `_astro/`.
 */
import { RECHECK_PARAM } from '../pwa/messages';

/** The engine directory URL for a site base path and the worker's own location. */
export function engineDirUrl(base: string, href: string): URL {
	const prefix = base.endsWith('/') ? base : `${base}/`;
	return new URL(`${prefix}engine/`, href);
}

/**
 * The engine's `manifest.json` as a page of build `build` asks for it (ADR-0012 build id): the
 * service worker answers from that build's cache, so a page never boots another build's engine
 * (src/pwa/precache.ts, T11 review M1). A server without the service worker ignores the query.
 */
export function engineManifestUrl(dir: URL, build: string): URL {
	const url = new URL('manifest.json', dir);
	url.searchParams.set('build', build);
	return url;
}

/**
 * An engine asset's URL; `recheck` marks the second fetch after a copy failed its check, which the
 * service worker takes from the network (src/pwa/messages.ts `RECHECK_PARAM`).
 */
export function engineAssetUrl(dir: URL, path: string, recheck = false): URL {
	const url = new URL(path, dir);
	if (recheck) url.searchParams.set(RECHECK_PARAM, '1');
	return url;
}
