// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The page's one GitHub client (github-client.ts, "One client per page"): the sync controller (T7),
 * the sign-in and repository views (T15) and the end-to-end hook share it, so one refresh runs at a
 * time and the ETags and object cache are shared. Lazy with the client. A test gives its own
 * (`githubClient(c)`).
 */
import { createGitHubClient, type GitHubClient } from './github-client';

let client: GitHubClient | null = null;

/** The GitHub client, one for the page (a test gives its own). */
export function githubClient(c?: GitHubClient): GitHubClient {
	if (c) client = c;
	return (client ??= createGitHubClient());
}
