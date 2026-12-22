// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The endpoint handlers of the fake GitHub: one `case` per entry of `GITHUB_ENDPOINTS`
 * (src/lib/storage/github/endpoints.ts), answering as GitHub does for what the provider relies on.
 * Over 400 lines because it is one `switch` over the endpoint table plus the JSON shapes it needs.
 * The shapes are checked against GitHub's OpenAPI description by openapi-drift.test.ts.
 */
import {
	GITHUB_API_ORIGIN,
	type GitHubRequestMatch,
} from '../../../src/lib/storage/github/endpoints';
import { base64Lines, decodeBase64, isTreeMode, makeCommit, type TreeEntry } from './git';
import type { FakeGitHub, TokenRecord } from './fake-github';
import { GitError, type FileRef, type GitRepo } from './store';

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

function err(status: number, message: string): Api {
	return { status, body: { message, documentation_url: DOCS, status: String(status) } };
}
const ok = (body: unknown, status = 200, headers?: Record<string, string>): Api => ({
	status,
	body,
	...(headers ? { headers } : {}),
});

function record(v: unknown): Record<string, unknown> | null {
	return typeof v === 'object' && v !== null && !Array.isArray(v)
		? (v as Record<string, unknown>)
		: null;
}

function isoDate(seconds: number): string {
	return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

// Shapes -------------------------------------------------------------------------------------

const repoUrl = (r: GitRepo, tail = ''): string =>
	`${GITHUB_API_ORIGIN}/repos/${r.fullName}${tail}`;

function ownerJson(f: FakeGitHub, login: string, type = 'User'): Record<string, unknown> {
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

function repoJson(f: FakeGitHub, r: GitRepo, t: TokenRecord): Record<string, unknown> {
	const level = f.accessOf(r, t);
	return {
		id: r.id,
		node_id: `R_${r.id}`,
		name: r.name,
		full_name: r.fullName,
		private: r.isPrivate,
		owner: ownerJson(f, r.owner),
		html_url: `https://github.com/${r.fullName}`,
		description: null,
		fork: false,
		url: repoUrl(r),
		default_branch: r.defaultBranch,
		visibility: r.isPrivate ? 'private' : 'public',
		archived: r.archived,
		disabled: false,
		permissions: {
			admin: false,
			maintain: level === 'write',
			push: level === 'write',
			triage: level === 'write',
			pull: level !== 'none',
		},
	};
}

function userJson(f: FakeGitHub, login: string): Record<string, unknown> {
	return { ...ownerJson(f, login), name: null, email: null };
}

function commitJson(r: GitRepo, sha: string): Record<string, unknown> {
	const c = r.commit(sha);
	if (!c) throw new GitError(404, 'Not Found');
	const sig = (s: { name: string; email: string; time: number }) => ({
		name: s.name,
		email: s.email,
		date: isoDate(s.time),
	});
	return {
		sha,
		node_id: `C_${sha.slice(0, 12)}`,
		url: repoUrl(r, `/git/commits/${sha}`),
		html_url: `https://github.com/${r.fullName}/commit/${sha}`,
		author: sig(c.author),
		committer: sig(c.committer),
		tree: { sha: c.tree, url: repoUrl(r, `/git/trees/${c.tree}`) },
		message: c.message,
		parents: c.parents.map((p) => ({
			sha: p,
			url: repoUrl(r, `/git/commits/${p}`),
			html_url: `https://github.com/${r.fullName}/commit/${p}`,
		})),
		verification: {
			verified: false,
			reason: 'unsigned',
			signature: null,
			payload: null,
			verified_at: null,
		},
	};
}

/** An entry of the commit list: the commit's own data under `commit`, the accounts beside it. */
function listedCommitJson(f: FakeGitHub, r: GitRepo, sha: string): Record<string, unknown> {
	const c = r.commit(sha);
	if (!c) throw new GitError(404, 'Not Found');
	const git = commitJson(r, sha);
	return {
		sha,
		node_id: git['node_id'],
		url: repoUrl(r, `/commits/${sha}`),
		html_url: git['html_url'],
		comments_url: repoUrl(r, `/commits/${sha}/comments`),
		commit: {
			url: git['url'],
			author: git['author'],
			committer: git['committer'],
			message: git['message'],
			tree: git['tree'],
			comment_count: 0,
			verification: git['verification'],
		},
		author: ownerJson(f, c.author.name),
		committer: ownerJson(f, c.committer.name),
		parents: git['parents'],
	};
}

function entryJson(r: GitRepo, e: TreeEntry, path: string): Record<string, unknown> {
	const tree = isTreeMode(e.mode);
	const type = tree ? 'tree' : e.mode === '160000' ? 'commit' : 'blob';
	const blob = type === 'blob' ? r.blob(e.sha) : null;
	return {
		path,
		mode: tree ? '040000' : e.mode,
		type,
		sha: e.sha,
		...(blob ? { size: blob.data.length } : {}),
		url: repoUrl(r, `/git/${type === 'tree' ? 'trees' : 'blobs'}/${e.sha}`),
	};
}

function refJson(r: GitRepo, ref: string): Record<string, unknown> {
	const sha = r.refs.get(ref) ?? '';
	return {
		ref,
		node_id: `REF_${ref}`,
		url: repoUrl(r, `/git/${ref}`),
		object: { type: 'commit', sha, url: repoUrl(r, `/git/commits/${sha}`) },
	};
}

/** One page of a list, with GitHub's `Link` header. */
function page<T>(items: readonly T[], c: Call): { items: T[]; headers: Record<string, string> } {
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

// Access ---------------------------------------------------------------------------------------

/** A repository the token may use; 404 for one it cannot see, 403 for a write it may not make. */
function repoFor(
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

function fullRef(ref: string): string {
	return ref.startsWith('refs/') ? ref : `refs/${ref}`;
}

const FILE_MODES = new Set(['100644', '100755', '120000', '160000']);

function checkPath(path: unknown): path is string {
	if (typeof path !== 'string' || path === '') return false;
	return path.split('/').every((s) => s !== '' && s !== '.' && s !== '..' && s !== '.git');
}

// The endpoints --------------------------------------------------------------------------------

export function routeApi(f: FakeGitHub, c: Call): Api {
	try {
		return route(f, c);
	} catch (e) {
		if (e instanceof GitError) return err(e.status, e.message);
		throw e;
	}
}

function route(f: FakeGitHub, c: Call): Api {
	const m = c.match;
	const t = c.token;
	switch (m.name) {
		case 'user':
			return ok(userJson(f, t.login));

		case 'installations': {
			if (t.kind !== 'app') {
				return err(
					403,
					'You must authenticate with an access token authorized to a GitHub App in order to list installations',
				);
			}
			const owners = [...new Set(f.grantedRepos(t).map((r) => r.owner))].sort();
			const p = page(owners, c);
			return ok(
				{
					total_count: owners.length,
					installations: p.items.map((owner) => ({
						id: f.installationId(owner),
						account: ownerJson(f, owner, owner === t.login ? 'User' : 'Organization'),
						repository_selection: t.repos === 'all' ? 'all' : 'selected',
						access_tokens_url: `${GITHUB_API_ORIGIN}/app/installations/${f.installationId(owner)}/access_tokens`,
						repositories_url: `${GITHUB_API_ORIGIN}/installation/repositories`,
						html_url: `https://github.com/settings/installations/${f.installationId(owner)}`,
						app_id: 1,
						target_id: f.userId(owner),
						target_type: 'User',
						permissions: { contents: t.contents, metadata: 'read' },
						events: [],
						created_at: isoDate(1_767_225_600),
						updated_at: isoDate(1_767_225_600),
						single_file_name: null,
						has_multiple_single_files: false,
						single_file_paths: [],
						app_slug: 'mainspring',
						suspended_at: null,
						suspended_by: null,
					})),
				},
				200,
				p.headers,
			);
		}

		case 'installationRepos': {
			const id = Number(m.params.installation_id);
			const owner = [...new Set(f.grantedRepos(t).map((r) => r.owner))].find(
				(o) => f.installationId(o) === id,
			);
			if (t.kind !== 'app' || owner === undefined) return err(404, 'Not Found');
			const repos = f.grantedRepos(t).filter((r) => r.owner === owner);
			const p = page(repos, c);
			return ok(
				{ total_count: repos.length, repositories: p.items.map((r) => repoJson(f, r, t)) },
				200,
				p.headers,
			);
		}

		case 'userRepos': {
			const p = page(f.grantedRepos(t), c);
			return ok(
				p.items.map((r) => repoJson(f, r, t)),
				200,
				p.headers,
			);
		}

		case 'branches': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', false);
			if ('status' in r) return r;
			const all = [...r.refs]
				.filter(([ref]) => ref.startsWith('refs/heads/'))
				.map(([ref, sha]) => ({
					name: ref.slice('refs/heads/'.length),
					commit: { sha, url: repoUrl(r, `/commits/${sha}`) },
					protected: false,
				}))
				.sort((a, b) => a.name.localeCompare(b.name));
			const p = page(all, c);
			return ok(p.items, 200, p.headers);
		}

		case 'commits': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', true);
			if ('status' in r) return r;
			const from = m.query['sha'] ?? r.defaultBranch;
			const start = r.head(from) ?? (r.commit(from) ? from : null);
			if (start === null) return err(404, 'Not Found');
			// First-parent history, which is what `git log -- path` lists for a linear one.
			const p = page(r.touching(start, m.query['path'] ?? ''), c);
			return ok(
				p.items.map((sha) => listedCommitJson(f, r, sha)),
				200,
				p.headers,
			);
		}

		case 'ref': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', true);
			if ('status' in r) return r;
			const ref = fullRef(m.params.ref);
			return r.refs.has(ref) ? ok(refJson(r, ref)) : err(404, 'Not Found');
		}

		case 'commit': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', true);
			if ('status' in r) return r;
			return ok(commitJson(r, m.params.commit_sha));
		}

		case 'tree': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', true);
			if ('status' in r) return r;
			// GitHub also takes a commit SHA or a branch name where a tree SHA goes.
			const given = m.params.tree_sha;
			const named = r.refs.get(`refs/heads/${given}`) ?? given;
			const sha = r.commit(named)?.tree ?? named;
			const tree = r.tree(sha);
			if (!tree) return err(404, 'Not Found');
			const recursive = m.query['recursive'] !== undefined;
			const list: Record<string, unknown>[] = [];
			const walk = (entries: readonly TreeEntry[], prefix: string): void => {
				for (const e of entries) {
					const path = prefix === '' ? e.name : `${prefix}/${e.name}`;
					list.push(entryJson(r, e, path));
					const sub = recursive && isTreeMode(e.mode) ? r.tree(e.sha) : null;
					if (sub) walk(sub.entries, path);
				}
			};
			walk(tree.entries, '');
			const truncated = list.length > f.maxTreeEntries;
			return ok({
				sha,
				url: repoUrl(r, `/git/trees/${sha}`),
				truncated,
				tree: truncated ? list.slice(0, f.maxTreeEntries) : list,
			});
		}

		case 'blob': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'read', true);
			if ('status' in r) return r;
			const b = r.blob(m.params.file_sha);
			if (!b) return err(404, 'Not Found');
			return ok({
				sha: b.sha,
				node_id: `B_${b.sha.slice(0, 12)}`,
				size: b.data.length,
				url: repoUrl(r, `/git/blobs/${b.sha}`),
				content: base64Lines(b.data),
				encoding: 'base64',
			});
		}

		case 'createBlob': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'write', true);
			if ('status' in r) return r;
			const b = record(c.body);
			if (!b || typeof b['content'] !== 'string') return err(422, 'Invalid request.');
			const data =
				b['encoding'] === 'base64' ? decodeBase64(b['content']) : Buffer.from(b['content'], 'utf8');
			if (!data) return err(422, 'Content is not valid Base64');
			const sha = r.putBlob(data);
			return ok({ sha, url: repoUrl(r, `/git/blobs/${sha}`) }, 201);
		}

		case 'createTree': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'write', true);
			if ('status' in r) return r;
			const b = record(c.body);
			if (!b || !Array.isArray(b['tree'])) return err(422, 'Invalid request.');
			const files = new Map<string, FileRef>();
			if (b['base_tree'] !== undefined) {
				const base = String(b['base_tree']);
				if (!r.tree(base)) return err(422, 'The tree base_tree does not exist');
				r.flatten(base).forEach((v, k) => files.set(k, v));
			}
			for (const raw of b['tree'] as unknown[]) {
				const e = record(raw);
				const sha = e?.['sha'];
				const mode = e?.['mode'] ?? '100644';
				if (!e || !checkPath(e['path']) || typeof sha !== 'string' || typeof mode !== 'string') {
					return err(422, 'Invalid tree entry');
				}
				if (!FILE_MODES.has(mode)) return err(422, `tree.mode ${mode} is not supported`);
				if (mode !== '160000' && !r.blob(sha)) return err(422, `tree.sha ${sha} is not a blob`);
				for (const k of [...files.keys()]) if (k.startsWith(`${e['path']}/`)) files.delete(k);
				files.set(e['path'], { mode, sha });
			}
			const root = r.buildTree(files);
			const tree = r.tree(root);
			return ok(
				{
					sha: root,
					url: repoUrl(r, `/git/trees/${root}`),
					truncated: false,
					tree: (tree?.entries ?? []).map((e) => entryJson(r, e, e.name)),
				},
				201,
			);
		}

		case 'createCommit': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'write', true);
			if ('status' in r) return r;
			const b = record(c.body);
			const parents = b?.['parents'];
			if (!b || typeof b['message'] !== 'string' || typeof b['tree'] !== 'string') {
				return err(422, 'Invalid request.');
			}
			if (!r.tree(b['tree'])) return err(422, 'Tree SHA does not exist');
			if (!Array.isArray(parents) || parents.some((p) => typeof p !== 'string' || !r.commit(p))) {
				return err(422, 'Parent SHA does not exist');
			}
			const author = f.signature(t.login);
			const sha = r.put(
				makeCommit({
					tree: b['tree'],
					parents: parents as string[],
					author,
					message: b['message'],
				}),
			);
			f.clock.advance(1000);
			return ok(commitJson(r, sha), 201);
		}

		case 'createRef': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'write', true);
			if ('status' in r) return r;
			const b = record(c.body);
			const ref = b?.['ref'];
			const sha = b?.['sha'];
			if (typeof ref !== 'string' || typeof sha !== 'string') return err(422, 'Invalid request.');
			if (!/^refs\/[^/]+\/./.test(ref)) return err(422, 'Reference name must start with refs/.');
			if (r.refs.has(ref)) return err(422, 'Reference already exists');
			if ([...r.refs.keys()].some((x) => x.startsWith(`${ref}/`) || ref.startsWith(`${x}/`)))
				return err(422, 'Reference update failed');
			if (!r.commit(sha)) return err(422, 'Object does not exist');
			r.setRef(ref, sha);
			return ok(refJson(r, ref), 201);
		}

		case 'updateRef': {
			const r = repoFor(f, c, m.params.owner, m.params.repo, 'write', true);
			if ('status' in r) return r;
			const b = record(c.body);
			if (!b || typeof b['sha'] !== 'string') return err(422, 'Invalid request.');
			if (b['force'] !== undefined && typeof b['force'] !== 'boolean') {
				return err(422, 'Invalid request.');
			}
			const ref = fullRef(m.params.ref);
			const current = r.refs.get(ref);
			if (current === undefined) return err(422, 'Reference does not exist');
			if (!r.commit(b['sha'])) return err(422, 'Object does not exist');
			if (b['force'] !== true && !r.isAncestor(current, b['sha'])) {
				return err(422, 'Update is not a fast forward');
			}
			r.setRef(ref, b['sha']);
			return ok(refJson(r, ref));
		}
	}
}
