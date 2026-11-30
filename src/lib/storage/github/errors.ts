// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * GitHub's statuses as the contract's `StorageError` kinds (endpoints.ts "Statuses", types.ts
 * `StorageError`). net.ts has already made the 5xx, the rate limits, a redirect and a network
 * failure into failures of their own; this maps what it returns. Decisions where the contract left
 * room (T8):
 *
 * | Status | Kind | Why |
 * | --- | --- | --- |
 * | 401 | `auth` | after the one refresh (api.ts) |
 * | 403 | `permission` | rate-limit 403s never get here (net.ts); `x-accepted-github-permissions` goes in the detail when the page may read it (endpoints.ts, contract notes T8) |
 * | 404, 410 | `not-found` | GitHub answers 404 for a private repository the account cannot see too |
 * | 409 | `not-found` | "Git Repository is empty": no branch, so nothing to read or commit on; the git endpoints cannot make a first commit |
 * | 422 | `server` | `updateRef`'s 422 is turned into `moved` by the provider before it gets here |
 * | other 4xx | `server` | a request the contract should not make |
 *
 * The detail names the endpoint and the status, never a URL, a token or GitHub's message.
 */
import { StorageFailure, storageError, type StorageError } from '../types';
import type { GitHubEndpointName } from './endpoints';

/** What a non-ok status of `name` is (module comment). */
export function statusError(
	name: GitHubEndpointName,
	status: number,
	headers?: Headers,
): StorageError {
	const at = `github: ${name} ${status}`;
	if (status === 401) return storageError('auth', at);
	if (status === 403) {
		const needs = headers?.get('x-accepted-github-permissions');
		return storageError(
			'permission',
			needs ? `${at} (needs ${needs.replace(/[^\w=,;-]/g, '')})` : at,
		);
	}
	if (status === 404 || status === 410) return storageError('not-found', at);
	if (status === 409) return storageError('not-found', `${at} (empty repository)`);
	return storageError('server', at);
}

export function statusFailure(
	name: GitHubEndpointName,
	status: number,
	headers?: Headers,
): StorageFailure {
	return new StorageFailure(statusError(name, status, headers));
}

/** A response that does not fit the contract: `server`. */
export function shapeFailure(name: GitHubEndpointName | 'relay', what: string): StorageFailure {
	return new StorageFailure(storageError('server', `github: ${name} answered without ${what}`));
}

/** True for a git object id as GitHub gives them (SHA-1, 40 hex digits). */
export function isSha(v: unknown): v is string {
	return typeof v === 'string' && /^[0-9a-f]{40}$/.test(v);
}
