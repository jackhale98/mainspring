// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The network guard (phase-4.md 13.3): a test fails on any request to a host other than the app's
 * own origin, the fake GitHub's hosts and an explicit allowlist, so no test ever reaches the real
 * GitHub or anything else. A request to another host is aborted (the page sees a network error) and
 * recorded; `fixtures.ts` fails the test at its end if any was recorded and no test took it.
 *
 * It routes only the requests it refuses (a predicate on the URL), so the app's own requests are
 * not slowed. Only `data:`, `blob:` and `about:` are let through unchecked: they never leave the
 * browser. A WebSocket is not routed by Playwright's `route`; the app opens none.
 */
import type { BrowserContext, Page } from '@playwright/test';

export interface GuardPolicy {
	/** The app's origin, e.g. `http://localhost:4321`. */
	readonly appOrigin: string;
	/** Hosts (with a port where there is one) that are allowed besides the app. */
	readonly hosts: ReadonlySet<string>;
}

/** Whether a request to `url` may leave the browser. */
export function isAllowed(url: string, policy: GuardPolicy): boolean {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return true; // not a URL the network sees
	}
	if (/^(data|blob|about):$/.test(u.protocol)) return true;
	const origin =
		u.protocol === 'ws:' || u.protocol === 'wss:' ? u.origin.replace(/^ws/, 'http') : u.origin;
	return origin === policy.appOrigin || policy.hosts.has(u.host);
}

export class NetworkGuard {
	private readonly hosts = new Set<string>();
	private readonly seen: string[] = [];

	constructor(
		readonly appOrigin: string,
		allowHosts: readonly string[] = [],
	) {
		allowHosts.forEach((h) => this.hosts.add(h));
	}

	/** Also lets requests to `host` (and port) through; the fake GitHub's hosts go here. */
	allowHost(...hosts: readonly string[]): void {
		hosts.forEach((h) => this.hosts.add(h));
	}

	allows(url: string): boolean {
		return isAllowed(url, { appOrigin: this.appOrigin, hosts: this.hosts });
	}

	/** Guards a context (every page and worker in it) or one page. */
	async attach(target: BrowserContext | Page): Promise<void> {
		await target.route(
			(url) => !this.allows(url.toString()),
			async (route) => {
				const r = route.request();
				this.seen.push(`${r.method()} ${r.url()}`);
				await route.abort('blockedbyclient');
			},
		);
	}

	/** The refused requests so far. */
	get violations(): readonly string[] {
		return this.seen;
	}

	/** The refused requests so far, forgotten: for a test that provokes one on purpose. */
	take(): string[] {
		return this.seen.splice(0);
	}
}
