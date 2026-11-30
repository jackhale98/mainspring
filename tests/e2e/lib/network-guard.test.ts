// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { NetworkGuard, isAllowed } from './network-guard';

const APP = 'http://localhost:4991';

describe('isAllowed', () => {
	const policy = { appOrigin: APP, hosts: new Set(['api.github.com', 'auth.mainspring.test']) };
	it('lets the app, the allowed hosts and non-network schemes through', () => {
		for (const u of [
			`${APP}/`,
			`${APP}/_astro/x.js?y=1`,
			'https://api.github.com/user',
			'https://auth.mainspring.test/github/login/device/code',
			'data:text/plain,hi',
			'blob:http://localhost:4991/uuid',
			'about:blank',
			'not a url',
			'ws://localhost:4991/socket',
		]) {
			expect(isAllowed(u, policy), u).toBe(true);
		}
	});
	it('refuses every other host, port, scheme and look-alike', () => {
		for (const u of [
			'https://github.com/login/device',
			'https://example.com/',
			'http://localhost:4321/',
			'https://localhost:4991/',
			'https://api.github.com.evil.test/user',
			'http://api.github.com:8080/user',
			'wss://example.com/s',
			'ws://localhost:1234/s',
			'https://raw.githubusercontent.com/x',
			'ftp://example.com/x',
		]) {
			expect(isAllowed(u, policy), u).toBe(false);
		}
	});
});

describe('NetworkGuard', () => {
	it('allows a host once told, and takes the violations it recorded', () => {
		const g = new NetworkGuard(APP, ['fonts.example']);
		expect(g.allows('https://fonts.example/a.woff2')).toBe(true);
		expect(g.allows('https://api.github.com/user')).toBe(false);
		g.allowHost('api.github.com');
		expect(g.allows('https://api.github.com/user')).toBe(true);
		expect(g.take()).toEqual([]);
	});
});
