// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * One repository of the fake GitHub: its git objects and its refs, with the tree arithmetic the
 * Git Data API needs (flatten a tree to paths, build nested trees from paths, ancestry for the
 * fast-forward check). No HTTP in here.
 */
import { makeTree, makeBlob, isTreeMode, type Bytes, type GitObject, type TreeEntry } from './git';

/** A file as a tree holds it: its mode and the SHA of its blob (or symlink, or gitlink). */
export interface FileRef {
	readonly mode: string;
	readonly sha: string;
}

/** A request the fake refuses with a status: thrown by `GitRepo`, turned into a response. */
export class GitError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export class GitRepo {
	readonly objects = new Map<string, GitObject>();
	/** Full ref names (`refs/heads/main`) to commit SHAs. */
	readonly refs = new Map<string, string>();
	/** Counts every change of a ref, so an ETag changes only when its head does. */
	readonly refVersion = new Map<string, number>();

	constructor(
		readonly id: number,
		readonly owner: string,
		readonly name: string,
		public isPrivate: boolean,
		public defaultBranch: string,
		/** Archived: read-only for everyone; GitHub answers 403 to a write. */
		public archived = false,
	) {}

	get fullName(): string {
		return `${this.owner}/${this.name}`;
	}

	/** A repository with no commit answers 409 on its git endpoints. */
	get empty(): boolean {
		return this.refs.size === 0;
	}

	put(o: GitObject): string {
		this.objects.set(o.sha, o);
		return o.sha;
	}

	putBlob(data: Bytes): string {
		return this.put(makeBlob(data));
	}

	blob(sha: string): Extract<GitObject, { type: 'blob' }> | null {
		const o = this.objects.get(sha);
		return o?.type === 'blob' ? o : null;
	}
	tree(sha: string): Extract<GitObject, { type: 'tree' }> | null {
		const o = this.objects.get(sha);
		return o?.type === 'tree' ? o : null;
	}
	commit(sha: string): Extract<GitObject, { type: 'commit' }> | null {
		const o = this.objects.get(sha);
		return o?.type === 'commit' ? o : null;
	}

	setRef(ref: string, sha: string): void {
		this.refs.set(ref, sha);
		this.refVersion.set(ref, (this.refVersion.get(ref) ?? 0) + 1);
	}

	head(branch: string): string | null {
		return this.refs.get(`refs/heads/${branch}`) ?? null;
	}

	/** Every non-tree entry under a tree, by full path. */
	flatten(treeSha: string, prefix = '', out = new Map<string, FileRef>()): Map<string, FileRef> {
		const t = this.tree(treeSha);
		if (!t) throw new GitError(422, `tree ${treeSha} does not exist`);
		for (const e of t.entries) {
			const path = prefix === '' ? e.name : `${prefix}/${e.name}`;
			if (isTreeMode(e.mode)) this.flatten(e.sha, path, out);
			else out.set(path, { mode: e.mode, sha: e.sha });
		}
		return out;
	}

	/** Writes the nested trees of `files` and returns the root tree's SHA. */
	buildTree(files: ReadonlyMap<string, FileRef>): string {
		const entries: TreeEntry[] = [];
		const dirs = new Map<string, Map<string, FileRef>>();
		for (const [path, f] of files) {
			const i = path.indexOf('/');
			if (i < 0) {
				entries.push({ name: path, mode: f.mode, sha: f.sha });
				continue;
			}
			const head = path.slice(0, i);
			let sub = dirs.get(head);
			if (!sub) dirs.set(head, (sub = new Map()));
			sub.set(path.slice(i + 1), f);
		}
		for (const [name, sub] of dirs) {
			if (entries.some((e) => e.name === name)) {
				throw new GitError(422, `${name} is both a file and a directory`);
			}
			entries.push({ name, mode: '40000', sha: this.buildTree(sub) });
		}
		return this.put(makeTree(entries));
	}

	/** True when `ancestor` is `descendant` or one of its ancestors. */
	isAncestor(ancestor: string, descendant: string): boolean {
		const seen = new Set<string>();
		const todo = [descendant];
		while (todo.length > 0) {
			const sha = todo.pop();
			if (sha === undefined || seen.has(sha)) continue;
			if (sha === ancestor) return true;
			seen.add(sha);
			todo.push(...(this.commit(sha)?.parents ?? []));
		}
		return false;
	}

	/** The object at `path` ('' the root) in a commit; null when it is not there. */
	at(sha: string, path: string): string | null {
		let cur = this.commit(sha)?.tree ?? null;
		for (const part of path === '' ? [] : path.split('/')) {
			if (cur === null) return null;
			cur = this.tree(cur)?.entries.find((e) => e.name === part)?.sha ?? null;
		}
		return cur;
	}

	/** The first-parent commits that changed `path`, newest first. */
	touching(sha: string, path: string): string[] {
		return this.history(sha).filter((c) => {
			const parent = this.commit(c)?.parents[0];
			return this.at(c, path) !== (parent === undefined ? null : this.at(parent, path));
		});
	}

	/** The commit's first-parent history, newest first. */
	history(sha: string | null): string[] {
		const out: string[] = [];
		let cur = sha;
		while (cur) {
			out.push(cur);
			cur = this.commit(cur)?.parents[0] ?? null;
		}
		return out;
	}
}
