// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The links between the plan and the repository's issues, read from the plan's text (phase-5.md 5.2 "The
 * link in the text"): custom attributes that TaskJuggler knows and ignores when it schedules.
 *
 * - **A task's issue** is any `reference` attribute whose address is an issue's, whatever the attribute is
 *   called; `ISSUE` is what the app writes. Of several uses of one attribute the last counts, as in
 *   TaskJuggler. A value written with a macro is not read.
 * - **A person's login** is the attribute `GitHub`. Logins ignore case.
 */
import type { CustomDecl } from '../tjp/edit/types';
import type { ResourceId, SymbolIndex, TaskId } from '../tjp/index';
import { parseIssueUrl, sameRepo, type IssueAddress } from './url';

export const ISSUE: CustomDecl = { id: 'Issue', name: 'Issue', type: 'reference' };
export const LOGIN: CustomDecl = { id: 'GitHub', name: 'GitHub', type: 'text' };

export interface IssueLink extends IssueAddress {
	readonly task: TaskId;
	/** The attribute that holds it. */
	readonly attr: string;
	readonly url: string;
}

type Uses = Pick<SymbolIndex, 'customAttributeUses'>;

/** Every link of a task to an issue, of any repository, in the order of the text. */
export function issueLinks(index: Uses): readonly IssueLink[] {
	const last = new Map<string, IssueLink | null>();
	for (const u of index.customAttributeUses) {
		if (u.scope !== 'task' || u.owner === null) continue;
		const at = u.value?.type === 'reference' ? parseIssueUrl(u.value.url) : null;
		const link =
			at && u.value?.type === 'reference'
				? { ...at, task: u.owner, attr: u.name, url: u.value.url }
				: null;
		last.set(`${u.owner} ${u.name}`, link);
	}
	return [...last.values()].filter((l) => l !== null);
}

/** The tasks of each issue of `repo`, by its number. */
export function tasksByIssue(index: Uses, repo: string): ReadonlyMap<number, readonly TaskId[]> {
	const out = new Map<number, TaskId[]>();
	for (const l of issueLinks(index)) {
		if (!sameRepo(l.repo, repo)) continue;
		const tasks = out.get(l.number);
		if (!tasks) out.set(l.number, [l.task]);
		else if (!tasks.includes(l.task)) tasks.push(l.task);
	}
	return out;
}

/** The issue a task is linked to. */
export const issueOf = (index: Uses, task: TaskId): IssueLink | null =>
	issueLinks(index).find((l) => l.task === task) ?? null;

/** The people with a login, by it in small letters. */
export function peopleByLogin(index: Uses): ReadonlyMap<string, ResourceId> {
	const out = new Map<string, ResourceId>();
	for (const [person, login] of logins(index)) {
		if (!out.has(login.toLowerCase())) out.set(login.toLowerCase(), person);
	}
	return out;
}

/** Each person's login, as written. */
export function logins(index: Uses): ReadonlyMap<ResourceId, string> {
	const out = new Map<ResourceId, string>();
	for (const u of index.customAttributeUses) {
		if (u.scope !== 'resource' || u.owner === null || u.name !== LOGIN.id) continue;
		const v = u.value;
		const login = v && (v.type === 'text' || v.type === 'richtext') ? asLogin(v.text) : null;
		if (login) out.set(u.owner, login);
		else out.delete(u.owner);
	}
	return out;
}

/** A login as GitHub makes them, from what someone typed (`@ana-dev`); null when it is not one. */
export function asLogin(text: string): string | null {
	const t = text.trim().replace(/^@/, '');
	return /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(t) ? t : null;
}

/** What someone typed as a task's issue: its address, or its number in `repo`. */
export function asIssue(text: string, repo: string | null): IssueAddress | null {
	const n = /^#?([1-9]\d{0,8})$/.exec(text.trim());
	if (n) return repo === null ? null : { repo, number: Number(n[1]) };
	return parseIssueUrl(text.trim());
}
