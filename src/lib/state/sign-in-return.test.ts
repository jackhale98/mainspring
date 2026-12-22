// SPDX-License-Identifier: GPL-2.0-or-later
// Coming back from GitHub (sign-in-return.ts): the answer leaves the address at once and goes back to where
// the person was; it is used once, in the tab that asked, with our state, in time; anything else is `lost`.
import { describe, expect, it, vi } from 'vitest';
import {
	keepPending,
	MAX_AGE_MS,
	resumeSignIn,
	takeSignInReturn,
	type ResumeApp,
	type PendingSignIn,
	type SignInReturn,
} from './sign-in-return';

const APP = 'https://app.test/mainspring/app/';
const pending: PendingSignIn = {
	state: 'st',
	verifier: 'v',
	redirectUri: APP,
	keep: 'device',
	mode: 'save',
	location: null,
	plan: 'ws:a',
	back: '?mode=text',
	at: 1000,
};

function tab(p: PendingSignIn | null = pending) {
	const m = new Map<string, string>();
	const store = () => ({
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, v),
		removeItem: (k: string) => void m.delete(k),
	});
	if (p) expect(keepPending(p, store)).toBe(true);
	const replace = vi.fn<(url: string) => void>();
	const at = (query: string, now = 2000): SignInReturn | null =>
		takeSignInReturn({ url: APP + query, replace, store, now: () => now });
	return { at, replace, m };
}

describe('takeSignInReturn', () => {
	it('leaves an ordinary address alone', () => {
		const t = tab();
		expect(t.at('?sample=x&mode=visual')).toBeNull();
		expect(t.at('?code=1')).toBeNull();
		expect(t.replace).not.toHaveBeenCalled();
		expect(t.m.size).toBe(1);
	});

	it('takes the code out of the address, back to where the person was, and works once', () => {
		const t = tab();
		expect(t.at('?code=abc&state=st')).toEqual({ kind: 'code', code: 'abc', pending });
		expect(t.replace).toHaveBeenCalledExactlyOnceWith('/mainspring/app/?mode=text');
		expect(t.at('?code=abc&state=st')).toEqual({ kind: 'lost', pending: null });
	});

	it('is denied when the person said no on GitHub', () => {
		expect(tab().at('?error=access_denied&state=st')).toEqual({ kind: 'denied', pending });
		expect(tab().at('?error=application_suspended&state=st')?.kind).toBe('lost');
	});

	it('hands on no code with another state, too late, or in a browser that did not ask', () => {
		expect(tab().at('?code=abc&state=evil')).toEqual({ kind: 'lost', pending });
		expect(tab().at('?code=abc&state=st', 1001 + MAX_AGE_MS)?.kind).toBe('lost');
		const other = tab(null);
		expect(other.at('?code=abc&state=st')).toEqual({ kind: 'lost', pending: null });
		expect(other.replace).toHaveBeenCalledWith('/mainspring/app/');
	});

	it('says when the browser keeps nothing', () => {
		const none = () => {
			throw new Error('blocked');
		};
		expect(keepPending(pending, none)).toBe(false);
	});
});

describe('resumeSignIn', () => {
	const back = (p: Partial<PendingSignIn>): SignInReturn => ({
		kind: 'code',
		code: 'c',
		pending: { ...pending, ...p },
	});
	const app = (planKey = 'ws:a') => {
		const reconnect = vi.fn(async (_signIn?: boolean) => undefined);
		const a: ResumeApp = {
			planKey,
			sync: { reconnect },
			githubAsk: null,
			commitOpen: false,
			commitText: null,
		};
		return { a, reconnect };
	};

	it('goes on with the plan it was for, and never saves or reconnects another', () => {
		const { a } = app();
		expect(resumeSignIn(a, back({}))).toBe(true);
		expect(a.githubAsk).toMatchObject({ mode: 'save', returned: { code: 'c' } });
		for (const mode of ['save', 'reconnect'] as const) {
			const other = app('ws:b');
			expect(resumeSignIn(other.a, back({ mode }))).toBe(false);
			expect(other.a.githubAsk).toBeNull();
		}
		expect(resumeSignIn(app('ws:b').a, back({ mode: 'open' }))).toBe(true);
		expect(resumeSignIn(app('ws:b').a, { kind: 'lost', pending: null })).toBe(true);
	});

	it('Reconnect asks for access once, not for another sign-in, and says why it was needed', async () => {
		const { a, reconnect } = app();
		resumeSignIn(a, back({ mode: 'reconnect', why: 'denied' }));
		expect(a.githubAsk?.why).toBe('denied');
		a.githubAsk!.done!(true);
		await vi.waitFor(() => expect(reconnect).toHaveBeenCalledExactlyOnceWith(false));
		expect(a.commitOpen).toBe(false);
	});

	it('gives back the Commit sheet with its message, also when the person closed the sign-in', async () => {
		for (const ok of [true, false]) {
			const { a, reconnect } = app();
			resumeSignIn(a, back({ mode: 'reconnect', commit: 'My words' }));
			a.githubAsk!.done!(ok);
			await vi.waitFor(() => expect(a.commitOpen).toBe(true));
			expect(a.commitText).toBe('My words');
			expect(reconnect).toHaveBeenCalledTimes(ok ? 1 : 0);
		}
	});
});
