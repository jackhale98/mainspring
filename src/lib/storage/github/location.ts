// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What a GitHub location may be made of (phase-4.md 10.1, 11.1; T15): the repository, the branch
 * and the folder come from the sign-in and repository views, which take them from GitHub's own
 * lists, and the folder may also be typed. Everything is checked again before it reaches the
 * provider, so a stored or typed value never makes a request that GitHub's path rules would read
 * differently (`..`, an empty segment, a `.git` folder) or that puts something unexpected in a URL.
 *
 * - **Owner and repository** are GitHub's names: letters, digits, `-`, `_` and `.`, and not `.` or
 *   `..` on their own.
 * - **Branch** follows `git check-ref-format`: no control character or space, none of `~ ^ : ? * [ \`,
 *   no `..`, `@{`, `//`, no leading `-` or `/`, no trailing `/`, `.` or `.lock`, and not `@`.
 * - **Folder** is `''` (the repository's root) or a workspace path (`isWorkspacePath`: no empty
 *   segment, no `.` or `..`, no backslash), without control characters, and with no `.git` segment,
 *   which GitHub refuses in a tree.
 */
import { isWorkspacePath } from '../../workspace/paths';
import type { GitHubLocation } from '../types';

export type LocationProblem = 'account' | 'owner' | 'repo' | 'branch' | 'dir';

/** Why a folder the person typed cannot be used (strings-github.ts words each). */
export type FolderProblem = 'segments' | 'dot' | 'git' | 'characters' | 'long';

const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const MAX_DIR = 1000;

const isName = (s: string): boolean => NAME.test(s) && s !== '.' && s !== '..';

/** Whether `s` is a branch name git accepts (module comment). */
export function isBranchName(s: string): boolean {
	if (s === '' || s.length > 255 || s === '@') return false;
	if (CONTROL.test(s) || /[ ~^:?*[\\]/.test(s)) return false;
	if (s.includes('..') || s.includes('@{') || s.includes('//')) return false;
	if (s.startsWith('-') || s.startsWith('/') || s.endsWith('/') || s.endsWith('.')) return false;
	if (s.endsWith('.lock')) return false;
	return s.split('/').every((p) => p !== '' && !p.startsWith('.') && !p.endsWith('.lock'));
}

/** The folder as a person may type it: spaces around it and slashes at its ends are not part of it. */
export function normalFolder(input: string): string {
	return input.trim().replace(/^\/+|\/+$/g, '');
}

/** The folder `input` names (`''` for the root), or why it cannot be used. */
export function folderOf(
	input: string,
):
	| { readonly ok: true; readonly dir: string }
	| { readonly ok: false; readonly problem: FolderProblem } {
	const dir = normalFolder(input);
	if (dir === '') return { ok: true, dir };
	if (dir.length > MAX_DIR) return { ok: false, problem: 'long' };
	if (CONTROL.test(dir)) return { ok: false, problem: 'characters' };
	const parts = dir.split('/');
	if (parts.some((p) => p.toLowerCase() === '.git')) return { ok: false, problem: 'git' };
	if (parts.some((p) => p === '.' || p === '..')) return { ok: false, problem: 'dot' };
	if (!isWorkspacePath(dir)) return { ok: false, problem: 'segments' };
	return { ok: true, dir };
}

/** What is wrong with `l`, or null when it can be used. */
export function locationProblem(l: GitHubLocation): LocationProblem | null {
	if (!/^[\x21-\x7e]{1,64}$/.test(l.account)) return 'account';
	if (!isName(l.owner)) return 'owner';
	if (!isName(l.repo)) return 'repo';
	if (!isBranchName(l.branch)) return 'branch';
	if (l.dir !== '' && !(folderOf(l.dir).ok && normalFolder(l.dir) === l.dir)) return 'dir';
	return null;
}
