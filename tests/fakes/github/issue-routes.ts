// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The endpoints of endpoints.ts that read and change the fake GitHub's issues (issues.ts), with GitHub's
 * semantics for what the issues adapter relies on.
 *
 * - **Issues turned off**: 410 on every call about an issue. The labels and people still answer.
 * - **Permission.** A token without the Issues permission (`TokenRecord.issues`) is refused with 403, but
 *   may read a public repository's issues, as anyone may. A write needs a repository the token was given.
 * - **Push access.** The fake takes a token's `contents` for the person's role: with `read` they make an
 *   issue, but its labels and assignees are dropped without a word; they may change the title, text and
 *   state of an issue of their own, and anything else is 403.
 * - **People** who cannot be assigned are dropped without a word.
 */
import type { FakeGitHub } from './fake-github';
import { err, ok, ownerJson, page, record, repoFor, type Api, type Call } from './http';
import { keyOf, PLAIN, type StoredIssue, type Tracker } from './issues';
import type { GitRepo } from './store';

/** The repository for a call about issues, and whether the person has push access; or a refusal. */
function gate(
	f: FakeGitHub,
	c: Call,
	p: { readonly owner: string; readonly repo: string },
	need: 'read' | 'write',
	about: 'issue' | 'repository',
): { readonly r: GitRepo; readonly t: Tracker; readonly push: boolean } | Api {
	const r = repoFor(f, c, p.owner, p.repo, 'read', false);
	if ('status' in r) return r;
	const granted = f.grantedRepos(c.token).includes(r);
	const may =
		need === 'read'
			? !r.isPrivate || c.token.issues !== 'none'
			: granted && c.token.issues === 'write';
	if (!may) return denied(c);
	if (need === 'write' && r.archived) return err(403, 'Repository was archived so is read-only.');
	const t = f.tracker.of(r);
	if (about === 'issue' && !t.enabled) return err(410, 'Issues are disabled for this repo');
	return { r, t, push: granted && c.token.contents === 'write' };
}

/** One call about issues, labels or assignable people. */
export function issueRoute(f: FakeGitHub, c: Call): Api {
	const { tracker } = f;
	const m = c.match;
	const b = record(c.body) ?? {};
	switch (m.name) {
		case 'issues': {
			const g = gate(f, c, m.params, 'read', 'issue');
			return 'status' in g ? g : list(f, g.r, g.t, c);
		}
		case 'createIssue': {
			const g = gate(f, c, m.params, 'write', 'issue');
			if ('status' in g) return g;
			const wrong = problem(b, true);
			if (wrong) return wrong;
			const body = typeof b['body'] === 'string' && b['body'] !== '' ? b['body'] : null;
			const i = tracker.make(g.r, c.token.login, String(b['title']).trim(), body);
			if (g.push) {
				i.labels = tracker.keys(g.r, strings(b['labels']) ?? []);
				i.assignees = tracker.allowed(g.r, strings(b['assignees']) ?? []);
			}
			return ok(tracker.json(g.r, i), 201);
		}
		case 'updateIssue': {
			const g = gate(f, c, m.params, 'write', 'issue');
			if ('status' in g) return g;
			const i = g.t.issues[Number(m.params.issue_number) - 1];
			if (!i) return err(404, 'Not Found');
			if (!g.push && i.author.toLowerCase() !== c.token.login.toLowerCase()) {
				return err(403, 'Must have admin rights to Repository.');
			}
			const wrong = problem(b, false);
			if (wrong) return wrong;
			tracker.change(i, () => patch(f, g.r, i, b, g.push));
			return ok(tracker.json(g.r, i));
		}
		case 'issue': {
			const g = gate(f, c, m.params, 'read', 'issue');
			if ('status' in g) return g;
			const i = g.t.issues[Number(m.params.issue_number) - 1];
			return i ? ok(tracker.json(g.r, i)) : err(404, 'Not Found');
		}
		case 'addAssignees':
		case 'removeAssignees': {
			const g = gate(f, c, m.params, 'write', 'issue');
			if ('status' in g) return g;
			const i = g.t.issues[Number(m.params.issue_number) - 1];
			if (!i) return err(404, 'Not Found');
			if (!g.push) return denied(c);
			const on = m.name === 'addAssignees';
			const people = strings(b['assignees']) ?? [];
			tracker.change(i, () => {
				if (on) i.assignees = [...new Set([...i.assignees, ...tracker.allowed(g.r, people)])];
				else {
					const off = new Set(people.map((l) => l.toLowerCase()));
					i.assignees = i.assignees.filter((l) => !off.has(l.toLowerCase()));
				}
			});
			const json = tracker.json(g.r, i);
			if (on) return ok(json, 201);
			// The description has no `archived_by` of a label here.
			const labels = i.labels.map((k) => {
				const {
					archived_at: _at,
					archived_by: _by,
					...rest
				} = record(tracker.labelJson(g.r, k)) ?? {};
				return rest;
			});
			return ok({ ...json, labels });
		}
		case 'assignees': {
			const g = gate(f, c, m.params, 'read', 'repository');
			if ('status' in g) return g;
			const p = page(tracker.people(g.r), c);
			return ok(
				p.items.map((l) => ownerJson(f, l)),
				200,
				p.headers,
			);
		}
		case 'labels': {
			const g = gate(f, c, m.params, 'read', 'repository');
			if ('status' in g) return g;
			const p = page([...g.t.labels.keys()], c);
			return ok(
				p.items.map((k) => tracker.labelJson(g.r, k)),
				200,
				p.headers,
			);
		}
		case 'createLabel': {
			const g = gate(f, c, m.params, 'write', 'repository');
			if ('status' in g) return g;
			if (!g.push) return denied(c);
			const { name, color, description } = b;
			if (typeof name !== 'string' || name.trim() === '') {
				return invalid('Label', 'missing_field', 'name');
			}
			if (g.t.labels.has(keyOf(name))) return invalid('Label', 'already_exists', 'name');
			if (color !== undefined && !/^[0-9a-f]{6}$/i.test(String(color))) {
				return invalid('Label', 'invalid', 'color');
			}
			const text = typeof description === 'string' ? description : null;
			if (text !== null && text.length > 100) return invalid('Label', 'invalid', 'description');
			tracker.addLabel(g.r, name, color === undefined ? PLAIN : String(color), text);
			return ok(tracker.labelJson(g.r, keyOf(name)), 201);
		}
		case 'addLabels':
		case 'removeLabel': {
			const g = gate(f, c, m.params, 'write', 'issue');
			if ('status' in g) return g;
			const i = g.t.issues[Number(m.params.issue_number) - 1];
			if (!i) return err(404, 'Not Found');
			if (!g.push) return denied(c);
			if (m.name === 'addLabels') {
				const names = strings(b['labels']);
				if (!names || names.length === 0) return invalid('Label', 'missing_field', 'labels');
				tracker.change(i, () => {
					i.labels = [...new Set([...i.labels, ...tracker.keys(g.r, names)])];
				});
			} else {
				const key = keyOf(m.params.name);
				if (!i.labels.includes(key)) return err(404, 'Label does not exist');
				tracker.change(i, () => {
					i.labels = i.labels.filter((l) => l !== key);
				});
			}
			return ok(i.labels.map((k) => tracker.labelJson(g.r, k)));
		}
		default:
			throw new Error(`fake GitHub: ${m.name} is not about issues`);
	}
}

function list(f: FakeGitHub, r: GitRepo, t: Tracker, c: Call): Api {
	const q = c.match.query;
	const state = q['state'] ?? 'open';
	if (!['open', 'closed', 'all'].includes(state)) return invalid('Issue', 'invalid', 'state');
	const by = q['sort'] === 'updated' ? 'updatedAt' : 'createdAt';
	const up = q['direction'] === 'asc' ? 1 : -1;
	const found = t.issues
		.filter((i) => state === 'all' || (i.closedAt === null) === (state === 'open'))
		.sort((a, b) => up * (a[by] - b[by] || a.number - b.number));
	const p = page(found, c);
	return ok(
		p.items.map((i) => f.tracker.json(r, i)),
		200,
		p.headers,
	);
}

function patch(
	f: FakeGitHub,
	r: GitRepo,
	i: StoredIssue,
	b: Record<string, unknown>,
	push: boolean,
): void {
	if (typeof b['title'] === 'string') i.title = b['title'].trim();
	if (b['body'] !== undefined) i.body = typeof b['body'] === 'string' ? b['body'] : null;
	if (b['state'] === 'closed') i.closedAt ??= f.now();
	if (b['state'] === 'open' && i.closedAt !== null) {
		i.closedAt = null;
		i.reopened = true;
	}
	if (!push) return;
	const labels = strings(b['labels']);
	if (labels) i.labels = f.tracker.keys(r, labels);
	const people = strings(b['assignees']);
	if (people) i.assignees = f.tracker.allowed(r, people);
}

/** The texts of a list, taking `{ name }` for a label as GitHub does; null when it is not a list. */
function strings(v: unknown): string[] | null {
	if (!Array.isArray(v)) return null;
	return v.map((x: unknown) => String(record(x)?.['name'] ?? x));
}

function denied(c: Call): Api {
	const by = c.token.kind === 'app' ? 'integration' : 'personal access token';
	return err(403, `Resource not accessible by ${by}`);
}

/** GitHub's 422 for a field. */
function invalid(resource: string, code: string, field: string): Api {
	return {
		status: 422,
		body: {
			message: 'Validation Failed',
			errors: [{ resource, code, field }],
			documentation_url: 'https://docs.github.com/rest',
			status: '422',
		},
	};
}

/** What is wrong with the fields of a new or changed issue. */
function problem(b: Record<string, unknown>, isNew: boolean): Api | null {
	const title = b['title'];
	if (isNew || title !== undefined) {
		if (typeof title !== 'string' || title.trim() === '') {
			return invalid('Issue', 'missing_field', 'title');
		}
	}
	const { state, body } = b;
	if (state !== undefined && state !== 'open' && state !== 'closed') {
		return invalid('Issue', 'invalid', 'state');
	}
	if (body !== undefined && body !== null && typeof body !== 'string') {
		return invalid('Issue', 'invalid', 'body');
	}
	for (const k of ['labels', 'assignees']) {
		if (b[k] !== undefined && !Array.isArray(b[k])) return invalid('Issue', 'invalid', k);
	}
	return null;
}
