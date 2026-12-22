// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the endpoint handlers of the fake GitHub share (routes.ts, issue-routes.ts): the shape of a call and
 * an answer, GitHub's error body, a page of a list with its `Link` header, an account's JSON, and which
 * repositories a token may use.
 */
import {
	GITHUB_API_ORIGIN,
	type GitHubRequestMatch,
} from '../../../src/lib/storage/github/endpoints';
import type { FakeGitHub, TokenRecord } from './fake-github';
import type { GitRepo } from './store';

export interface Api {
	readonly status: number;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>>;
}
export interface Call {
	readonly match: GitHubRequestMatch;
	readonly token: TokenRecord;
	readonly body: unknown;
	readonly url: URL;
}

const DOCS = 'https://docs.github.com/rest';

export function err(status: number, message: string): Api {
	return { status, body: { message, documentation_url: DOCS, status: String(status) } };
}
export const ok = (body: unknown, status = 200, headers?: Record<string, string>): Api => ({
	status,
	body,
	...(headers ? { headers } : {}),
});

export function record(v: unknown): Record<string, unknown> | null {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
		? (v as Record<string, unknown>)
		: null;
}

export function isoDate(seconds: number): string {
	return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

export const repoUrl = (r: GitRepo, tail = ''): string =>
	`${GITHUB_API_ORIGIN}/repos/${r.fullName}${tail}`;

export function ownerJson(f: FakeGitHub, login: string, type = 'User'): Record<string, unknown> {
	return {
		login,
		id: f.userId(login),
		node_id: `U_${login}`,
		avatar_url: `https://avatars.githubusercontent.com/u/${f.userId(login)}?v=4`,
		gravatar_id: '',
		url: `${GITHUB_API_ORIGIN}/users/${login}`,
		html_url: `https://github.com/${login}`,
		type,
		site_admin: false,
	};
}

/** One page of a list, with GitHub's `Link` header. */
export function page<T>(
	items: readonly T[],
	c: Call,
): { items: T[]; headers: Record<string, string> } {
	const per = Math.min(100, Math.max(1, Number(c.match.query['per_page']) || 30));
	const n = Math.max(1, Number(c.match.query['page']) || 1);
	const last = Math.max(1, Math.ceil(items.length / per));
	const link = (p: number, rel: string): string => {
		const u = new URL(c.url);
		u.searchParams.set('per_page', String(per));
		u.searchParams.set('page', String(p));
		return `<${u.toString()}>; rel="${rel}"`;
	};
	const links = [
		...(n > 1 ? [link(n - 1, 'prev')] : []),
		...(n < last ? [link(n + 1, 'next'), link(last, 'last')] : []),
		...(n > 1 ? [link(1, 'first')] : []),
	];
	return {
		items: items.slice((n - 1) * per, n * per),
		headers: links.length > 0 ? { link: links.join(', ') } : {},
	};
}

/** A repository the token may use; 404 for one it cannot see, 403 for a write it may not make. */
export function repoFor(
	f: FakeGitHub,
	c: Call,
	owner: string,
	name: string,
	need: 'read' | 'write',
	git: boolean,
): GitRepo | Api {
	const r = f.findRepo(owner, name);
	if (!r) return err(404, 'Not Found');
	const level = f.accessOf(r, c.token);
	if (level === 'none') return err(404, 'Not Found');
	if (need === 'write' && level !== 'write') {
		const by = c.token.kind === 'app' ? 'integration' : 'personal access token';
		return err(403, `Resource not accessible by ${by}`);
	}
	if (need === 'write' && r.archived) return err(403, 'Repository was archived so is read-only.');
	if (git && r.empty) return err(409, 'Git Repository is empty.');
	return r;
}
