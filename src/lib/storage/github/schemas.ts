// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The bodies of the GitHub calls in endpoints.ts (phase-4.md 7.3, 13.3): what the provider (T8)
 * sends and the fields it reads, a subset of GitHub's schemas. The fake (T9) may answer with more
 * fields; the drift test checks its full responses against GitHub's OpenAPI description. Types
 * only.
 *
 * Contract notes (T3): `updateRef`'s body types `force` as `false`, so no forced update can be
 * written (8.1 #4); `createTree` entries are blobs only and never delete (8.1 #5); blob content
 * is base64 both ways (endpoints.ts, bytes). `GitHubIo` has one entry per endpoint of
 * `GITHUB_ENDPOINTS` (schemas.test.ts checks the keys).
 *
 * Contract notes (T8): an installation's `account` is a user or an organization with a `login`,
 * but an enterprise installation's has only a `slug` (and a `name`); the type is widened to say
 * so, and the listing names it by the first it has (github/listing.ts).
 */

export interface GitHubUser {
	readonly id: number;
	readonly login: string;
}
export interface GitHubInstallation {
	readonly id: number;
	/** `login` for a user or an organization; an enterprise has `slug` and `name` (T8 notes). */
	readonly account: {
		readonly login?: string;
		readonly slug?: string;
		readonly name?: string;
	} | null;
	readonly repository_selection: 'all' | 'selected';
	readonly permissions: Readonly<Record<string, string>>;
}
export interface GitHubRepository {
	readonly id: number;
	readonly name: string;
	readonly full_name: string;
	readonly owner: { readonly login: string };
	readonly private: boolean;
	readonly default_branch: string;
	readonly permissions?: { readonly pull: boolean; readonly push: boolean };
}
/** One repository, as `repo` answers (Phase 5). */
export interface GitHubRepositoryDetail {
	readonly full_name: string;
	readonly private: boolean;
	readonly has_issues: boolean;
}
export interface GitHubBranch {
	readonly name: string;
	readonly commit: { readonly sha: string };
}
export interface GitRef {
	readonly ref: string;
	readonly object: { readonly type: string; readonly sha: string };
}
export interface GitCommit {
	readonly sha: string;
	readonly message: string;
	readonly tree: { readonly sha: string };
	readonly parents: readonly { readonly sha: string }[];
	/** `date` is ISO 8601. */
	readonly author: { readonly name: string; readonly email: string; readonly date: string };
}
export interface GitTreeEntry {
	readonly path: string;
	readonly mode: string;
	readonly type: 'blob' | 'tree' | 'commit';
	readonly sha: string;
	readonly size?: number;
}
export interface GitTree {
	readonly sha: string;
	readonly truncated: boolean;
	readonly tree: readonly GitTreeEntry[];
}
export interface GitBlob {
	readonly sha: string;
	readonly size: number;
	readonly encoding: 'base64';
	/** Base64, possibly with line breaks. */
	readonly content: string;
}
/** A `createTree` entry: a blob at a path under the root of the repository. */
export interface GitTreeWrite {
	readonly path: string;
	/** The file's mode in the base tree; `100644` for a new file. */
	readonly mode: '100644' | '100755';
	readonly type: 'blob';
	readonly sha: string;
}

/** One entry of `commits` (T42): the commit's own data is under `commit`. */
export interface GitHubCommit {
	readonly sha: string;
	readonly commit: {
		readonly message: string;
		readonly author: { readonly name?: string; readonly date?: string } | null;
	};
	readonly parents: readonly { readonly sha: string }[];
}

/** One entry of `issues`, and what a create or an update answers (Phase 5). */
export interface GitHubIssue {
	readonly number: number;
	readonly title: string;
	readonly body?: string | null;
	/** `open` or `closed`. */
	readonly state: string;
	readonly html_url: string;
	readonly updated_at: string;
	readonly assignees?: readonly { readonly login: string }[];
	/** Text alone in old answers. */
	readonly labels: readonly (string | { readonly name?: string })[];
	/** There when it is a pull request. */
	readonly pull_request?: object;
}
export interface GitHubLabel {
	readonly name: string;
}

/** Request bodies and responses per endpoint (`body: null` for a GET). */
export interface GitHubIo {
	user: { body: null; response: GitHubUser };
	installations: {
		body: null;
		response: {
			readonly total_count: number;
			readonly installations: readonly GitHubInstallation[];
		};
	};
	installationRepos: {
		body: null;
		response: { readonly total_count: number; readonly repositories: readonly GitHubRepository[] };
	};
	userRepos: { body: null; response: readonly GitHubRepository[] };
	branches: { body: null; response: readonly GitHubBranch[] };
	commits: { body: null; response: readonly GitHubCommit[] };
	ref: { body: null; response: GitRef };
	commit: { body: null; response: GitCommit };
	tree: { body: null; response: GitTree };
	blob: { body: null; response: GitBlob };
	createBlob: {
		body: { readonly content: string; readonly encoding: 'base64' };
		response: { readonly sha: string };
	};
	createTree: {
		body: { readonly base_tree: string; readonly tree: readonly GitTreeWrite[] };
		response: { readonly sha: string };
	};
	createCommit: {
		body: { readonly message: string; readonly tree: string; readonly parents: readonly string[] };
		response: GitCommit;
	};
	createRef: { body: { readonly ref: string; readonly sha: string }; response: GitRef };
	updateRef: { body: { readonly sha: string; readonly force: false }; response: GitRef };
	repo: { body: null; response: GitHubRepositoryDetail };
	issues: { body: null; response: readonly GitHubIssue[] };
	createIssue: {
		body: {
			readonly title: string;
			readonly body?: string;
			readonly assignees?: readonly string[];
		};
		response: GitHubIssue;
	};
	updateIssue: {
		body: {
			readonly title?: string;
			readonly body?: string;
			readonly state?: 'open' | 'closed';
		};
		response: GitHubIssue;
	};
	issue: { body: null; response: GitHubIssue };
	addAssignees: { body: { readonly assignees: readonly string[] }; response: GitHubIssue };
	removeAssignees: { body: { readonly assignees: readonly string[] }; response: GitHubIssue };
	assignees: { body: null; response: readonly { readonly login: string }[] };
	labels: { body: null; response: readonly GitHubLabel[] };
	createLabel: {
		body: { readonly name: string; readonly color: string; readonly description: string };
		response: GitHubLabel;
	};
	addLabels: {
		body: { readonly labels: readonly string[] };
		response: readonly GitHubLabel[];
	};
	removeLabel: { body: null; response: readonly GitHubLabel[] };
}

export type GitHubBody<N extends keyof GitHubIo> = GitHubIo[N]['body'];
export type GitHubResponse<N extends keyof GitHubIo> = GitHubIo[N]['response'];

// The device flow through the sign-in relay (endpoints.ts `SIGN_IN_RELAY`).

export interface DeviceCodeRequest {
	readonly client_id: string;
}
export interface DeviceCodeResponse {
	readonly device_code: string;
	readonly user_code: string;
	readonly verification_uri: string;
	/** Seconds. */
	readonly expires_in: number;
	/** Seconds between polls; `slow_down` adds 5. */
	readonly interval: number;
}
/** The exchange of either flow, or a refresh (the worker adds the client secret to all but the device code's). */
export type AccessTokenRequest =
	| {
			readonly client_id: string;
			readonly device_code: string;
			readonly grant_type: 'urn:ietf:params:oauth:grant-type:device_code';
	  }
	| {
			readonly client_id: string;
			readonly refresh_token: string;
			readonly grant_type: 'refresh_token';
	  }
	| {
			readonly client_id: string;
			readonly code: string;
			readonly code_verifier: string;
			readonly redirect_uri: string;
	  };
export type AccessTokenError =
	| 'authorization_pending'
	| 'slow_down'
	| 'expired_token'
	| 'access_denied'
	| 'incorrect_device_code'
	| 'bad_verification_code'
	| 'redirect_uri_mismatch'
	| 'bad_refresh_token'
	| 'unsupported_grant_type'
	| 'incorrect_client_credentials'
	| 'device_flow_disabled';
export type AccessTokenResponse =
	| {
			readonly access_token: string;
			readonly token_type: 'bearer';
			/** Seconds; app tokens last 8 h. */
			readonly expires_in?: number;
			readonly refresh_token?: string;
			readonly refresh_token_expires_in?: number;
	  }
	| {
			readonly error: AccessTokenError;
			readonly error_description?: string;
			/** With `slow_down`: the new interval, seconds. */
			readonly interval?: number;
	  };
