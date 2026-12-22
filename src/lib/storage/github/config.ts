// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The GitHub App's sign-in configuration (phase-4.md 7.3 option B, 10.1, 20; ADR-0019 #2): the
 * worker that relays the device flow, and the app's client id (public, may be in the bundle). Both
 * come from the build's environment, `PUBLIC_GITHUB_RELAY_ORIGIN` (an `https://` origin) and
 * `PUBLIC_GITHUB_APP_CLIENT_ID`. Neither has a default: until the user registers the app and
 * chooses the worker's host (T10), the shipped build has none, `githubAppConfig()` is null, the
 * device flow cannot start (auth.ts answers `unsupported`) and the UI offers only "Use a token
 * instead". net.ts sends sign-in calls to this origin only.
 */
import { isRelayOrigin } from '../net';

export interface GitHubAppConfig {
	/** The relay's origin, e.g. `https://auth.example.org` (no path). */
	readonly relayOrigin: string;
	readonly clientId: string;
}

const CLIENT_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** The configuration in `env` (default the build's), or null when it is missing or malformed. */
export function githubAppConfig(
	env: Readonly<Record<string, unknown>> = import.meta.env,
): GitHubAppConfig | null {
	const relay = env['PUBLIC_GITHUB_RELAY_ORIGIN'];
	const id = env['PUBLIC_GITHUB_APP_CLIENT_ID'];
	if (typeof relay !== 'string') return null;
	// An address copied from a browser ends in a slash (user, 2026-12-22).
	const relayOrigin = relay.trim().replace(/\/$/, '');
	if (!isRelayOrigin(relayOrigin)) return null;
	const clientId = typeof id === 'string' ? id.trim() : '';
	if (!CLIENT_ID.test(clientId)) return null;
	return { relayOrigin, clientId };
}
