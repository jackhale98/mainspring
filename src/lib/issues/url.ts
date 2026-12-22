// SPDX-License-Identifier: GPL-2.0-or-later
/** The address of a GitHub issue: read as text, so that nothing odd in it is mended (github.ts, links.ts). */
export interface IssueAddress {
	/** `owner/name`, as written. */
	readonly repo: string;
	readonly number: number;
}

export const issueUrl = (repo: string, n: number): string =>
	`https://github.com/${repo.split('/').map(encodeURIComponent).join('/')}/issues/${n}`;

/** Not `new URL`, which would mend a port, a user name or a backslash. */
export function parseIssueUrl(url: string): IssueAddress | null {
	const m =
		/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d{0,8})\/?(?:[?#].*)?$/.exec(url);
	return m?.[1] ? { repo: m[1], number: Number(m[2]) } : null;
}

/** Repositories ignore case. */
export const sameRepo = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
