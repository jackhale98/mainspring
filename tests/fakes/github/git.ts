// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Git object hashing for the fake GitHub (phase-4.md 13.3): the same bytes and SHA-1 as `git`, so
 * a tree the provider pushes can be compared with a real `git` computation (git.test.ts does).
 * Nothing here knows about GitHub or HTTP.
 */
import { createHash } from 'node:crypto';

export type Bytes = Uint8Array;

export interface TreeEntry {
	readonly name: string;
	/** As git stores it: `100644`, `100755`, `120000`, `160000` or `40000` (a tree). */
	readonly mode: string;
	readonly sha: string;
}
export interface Signature {
	readonly name: string;
	readonly email: string;
	/** Seconds since the epoch. */
	readonly time: number;
}

export type GitObject =
	| { readonly type: 'blob'; readonly sha: string; readonly data: Bytes }
	| { readonly type: 'tree'; readonly sha: string; readonly entries: readonly TreeEntry[] }
	| {
			readonly type: 'commit';
			readonly sha: string;
			readonly tree: string;
			readonly parents: readonly string[];
			readonly author: Signature;
			readonly committer: Signature;
			readonly message: string;
	  };

export function isTreeMode(mode: string): boolean {
	return mode === '40000' || mode === '040000';
}

/** `sha1("<type> <size>\0" + body)`, git's object id. */
export function hashObject(type: 'blob' | 'tree' | 'commit', body: Bytes): string {
	return createHash('sha1')
		.update(Buffer.from(`${type} ${body.length}\0`))
		.update(body)
		.digest('hex');
}

export function blobSha(data: Bytes): string {
	return hashObject('blob', data);
}

/** Git's tree order: bytewise on the name, with a '/' appended to a tree's name. */
export function sortEntries(entries: readonly TreeEntry[]): TreeEntry[] {
	const key = (e: TreeEntry): Buffer =>
		Buffer.from(isTreeMode(e.mode) ? `${e.name}/` : e.name, 'utf8');
	return [...entries].sort((a, b) => Buffer.compare(key(a), key(b)));
}

export function treeBody(entries: readonly TreeEntry[]): Buffer {
	return Buffer.concat(
		sortEntries(entries).flatMap((e) => [
			Buffer.from(`${e.mode.replace(/^0+/, '')} ${e.name}\0`, 'utf8'),
			Buffer.from(e.sha, 'hex'),
		]),
	);
}

function signatureLine(role: string, s: Signature): string {
	return `${role} ${s.name} <${s.email}> ${s.time} +0000`;
}

/** The commit text git hashes: headers, an empty line, then the message exactly as given. */
export function commitBody(c: {
	tree: string;
	parents: readonly string[];
	author: Signature;
	committer: Signature;
	message: string;
}): Buffer {
	const lines = [
		`tree ${c.tree}`,
		...c.parents.map((p) => `parent ${p}`),
		signatureLine('author', c.author),
		signatureLine('committer', c.committer),
	];
	return Buffer.from(`${lines.join('\n')}\n\n${c.message}`, 'utf8');
}

export function makeBlob(data: Bytes): GitObject {
	return { type: 'blob', sha: blobSha(data), data };
}

export function makeTree(entries: readonly TreeEntry[]): GitObject {
	const sorted = sortEntries(entries);
	return { type: 'tree', sha: hashObject('tree', treeBody(sorted)), entries: sorted };
}

export function makeCommit(c: {
	tree: string;
	parents: readonly string[];
	author: Signature;
	committer?: Signature;
	message: string;
}): GitObject {
	const committer = c.committer ?? c.author;
	return {
		type: 'commit',
		sha: hashObject('commit', commitBody({ ...c, committer })),
		tree: c.tree,
		parents: c.parents,
		author: c.author,
		committer,
		message: c.message,
	};
}

/** Base64 as GitHub returns blob content: a line break every 60 characters and at the end. */
export function base64Lines(data: Bytes): string {
	const b64 = Buffer.from(data).toString('base64');
	return (b64.match(/.{1,60}/g) ?? []).map((l) => `${l}\n`).join('');
}

/** Decodes base64 that may contain line breaks; null when it is not base64. */
export function decodeBase64(text: string): Buffer | null {
	const clean = text.replace(/[\r\n]/g, '');
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) return null;
	return Buffer.from(clean, 'base64');
}
