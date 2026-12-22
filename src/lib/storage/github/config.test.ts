// SPDX-License-Identifier: GPL-2.0-or-later
// The GitHub App's sign-in configuration (config.ts; phase-4.md 20, T10): none by default, so the
// shipped build cannot start the device flow until the user configures the relay.
import { describe, expect, it } from 'vitest';
import { githubAppConfig, githubInstallUrl } from './config';

describe('githubAppConfig', () => {
	it('is null in a build without the configuration (the default)', () => {
		expect(githubAppConfig()).toBeNull();
		expect(githubAppConfig({})).toBeNull();
	});

	it('takes an https origin and a client id', () => {
		expect(
			githubAppConfig({
				PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org',
				PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc123',
			}),
		).toEqual({ relayOrigin: 'https://auth.example.org', clientId: 'Iv1.abc123' });
	});

	it('takes values as they are pasted: a final slash, spaces around', () => {
		expect(
			githubAppConfig({
				PUBLIC_GITHUB_RELAY_ORIGIN: ' https://auth.example.org/ ',
				PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.abc123\n',
			}),
		).toEqual({ relayOrigin: 'https://auth.example.org', clientId: 'Iv1.abc123' });
	});

	it('refuses a relay that is not an https origin, and a malformed client id', () => {
		for (const relay of [
			'http://auth.example.org',
			'https://auth.example.org//',
			'https://auth.example.org/relay',
			'https://u:p@auth.example.org',
			'auth.example.org',
		]) {
			expect(
				githubAppConfig({
					PUBLIC_GITHUB_RELAY_ORIGIN: relay,
					PUBLIC_GITHUB_APP_CLIENT_ID: 'Iv1.x',
				}),
				relay,
			).toBeNull();
		}
		expect(
			githubAppConfig({
				PUBLIC_GITHUB_RELAY_ORIGIN: 'https://auth.example.org',
				PUBLIC_GITHUB_APP_CLIENT_ID: 'id with spaces',
			}),
		).toBeNull();
	});
});

describe('githubInstallUrl', () => {
	it("is the app's install page, and null without a well-formed name", () => {
		expect(githubInstallUrl({ PUBLIC_GITHUB_APP_SLUG: ' my-app ' })).toBe(
			'https://github.com/apps/my-app/installations/new',
		);
		for (const slug of [undefined, '', 'My App', '../x', 'a/b', '-a', 'a?b'])
			expect(githubInstallUrl({ PUBLIC_GITHUB_APP_SLUG: slug }), String(slug)).toBeNull();
	});
});
