// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Over 400 lines because the TypeScript-to-shape reader, the comparison and the response validator
 * belong together (each is about 80 lines) and are used by nothing else.
 *
 * The drift guard (phase-4.md 13.3): the GitHub provider's contract and the fake are checked
 * against GitHub's published REST description, so neither can quietly invent an endpoint, a field
 * or a type. The description is the vendored subset `openapi-subset.json` (test-only, never
 * shipped; MIT; refreshed by scripts/dev/refresh-github-openapi.mjs), so CI needs no network.
 *
 * 1. Every endpoint of endpoints.ts (method, path, success statuses, path and query parameters)
 *    is in the description, and the subset holds no other.
 * 2. Every field schemas.ts declares, in a response or a request body, exists in the description
 *    with the same type (schemas.ts is read as TypeScript source, so a new field is checked the
 *    day it is added).
 * 3. Every response of the fake validates against the description: each field it emits is
 *    declared with the right type; the git-data endpoints, branches and labels also carry every field
 *    the description requires. (The user, installation and repository objects, and an issue with its
 *    people, have dozens of required URL fields the provider never reads; for them the fake carries
 *    the fields schemas.ts reads.)
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
	GITHUB_ENDPOINTS,
	type GitHubEndpointName,
} from '../../../src/lib/storage/github/endpoints';
import { OPERATIONS } from '../../../scripts/dev/refresh-github-openapi.mjs';
import { FakeGitHub } from './fake-github';
import subset from './openapi-subset.json';
import { send } from './testing';

// The description ------------------------------------------------------------------------------

interface Schema {
	type?: string;
	nullable?: boolean;
	enum?: unknown[];
	properties?: Record<string, Schema>;
	required?: string[];
	items?: Schema;
	anyOf?: Schema[];
	oneOf?: Schema[];
	allOf?: Schema[];
	additionalProperties?: boolean | Schema;
}
interface Operation {
	parameters: { name: string; in: string; required: boolean }[];
	requestBody: Schema | null;
	statuses: string[];
	responses: Record<string, Schema | null>;
}
const OPS = subset.operations as unknown as Record<string, Operation>;

function opOf(name: GitHubEndpointName): Operation {
	const e = GITHUB_ENDPOINTS[name];
	const op = OPS[`${e.method} ${e.path}`];
	if (!op) throw new Error(`the description has no ${e.method} ${e.path}`);
	return op;
}

/** The alternatives a schema offers (anyOf, oneOf, allOf flattened), or itself. */
function alternatives(s: Schema): Schema[] {
	const parts = [...(s.anyOf ?? []), ...(s.oneOf ?? []), ...(s.allOf ?? [])];
	return parts.length === 0 ? [s] : parts.flatMap(alternatives);
}
const isNullable = (s: Schema): boolean =>
	s.nullable === true || alternatives(s).some((a) => a.nullable === true || a.type === 'null');

// schemas.ts as shapes ---------------------------------------------------------------------------

type Shape =
	| { k: 'string' | 'number' | 'boolean' | 'record' }
	| { k: 'literal'; values: (string | boolean)[] }
	| { k: 'object'; props: Record<string, { shape: Shape; optional: boolean }> }
	| { k: 'array'; item: Shape }
	| { k: 'nullable'; of: Shape }
	| { k: 'union'; of: Shape[] };

const SOURCE = ts.createSourceFile(
	'schemas.ts',
	readFileSync(new URL('../../../src/lib/storage/github/schemas.ts', import.meta.url), 'utf8'),
	ts.ScriptTarget.ES2022,
	true,
);
const INTERFACES = new Map<string, ts.InterfaceDeclaration>();
const ALIASES = new Map<string, ts.TypeAliasDeclaration>();
SOURCE.forEachChild((n) => {
	if (ts.isInterfaceDeclaration(n)) INTERFACES.set(n.name.text, n);
	if (ts.isTypeAliasDeclaration(n)) ALIASES.set(n.name.text, n);
});

function members(ms: ts.NodeArray<ts.TypeElement>): Shape {
	const props: Record<string, { shape: Shape; optional: boolean }> = {};
	for (const m of ms) {
		if (!ts.isPropertySignature(m) || !m.type) continue;
		props[m.name.getText(SOURCE)] = {
			shape: shapeOf(m.type),
			optional: m.questionToken !== undefined,
		};
	}
	return { k: 'object', props };
}

function shapeOf(n: ts.TypeNode): Shape {
	if (ts.isParenthesizedTypeNode(n)) return shapeOf(n.type);
	if (ts.isTypeOperatorNode(n)) return shapeOf(n.type); // readonly X[]
	if (ts.isArrayTypeNode(n)) return { k: 'array', item: shapeOf(n.elementType) };
	if (ts.isTypeLiteralNode(n)) return members(n.members);
	if (n.kind === ts.SyntaxKind.StringKeyword) return { k: 'string' };
	if (n.kind === ts.SyntaxKind.NumberKeyword) return { k: 'number' };
	if (n.kind === ts.SyntaxKind.BooleanKeyword) return { k: 'boolean' };
	if (n.kind === ts.SyntaxKind.ObjectKeyword) return { k: 'record' };
	if (ts.isLiteralTypeNode(n)) {
		if (ts.isStringLiteral(n.literal)) return { k: 'literal', values: [n.literal.text] };
		if (n.literal.kind === ts.SyntaxKind.FalseKeyword) return { k: 'literal', values: [false] };
		if (n.literal.kind === ts.SyntaxKind.TrueKeyword) return { k: 'literal', values: [true] };
	}
	if (ts.isUnionTypeNode(n)) {
		const parts = n.types.filter(
			(t) => !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword),
		);
		const nullable = parts.length !== n.types.length;
		const shapes = parts.map(shapeOf);
		const first = shapes[0];
		const merged: Shape =
			shapes.length > 0 && shapes.every((s) => s.k === 'literal')
				? {
						k: 'literal',
						values: shapes.flatMap((s) => (s.k === 'literal' ? s.values : [])),
					}
				: shapes.length > 1
					? { k: 'union', of: shapes }
					: (first ?? { k: 'string' });
		return nullable ? { k: 'nullable', of: merged } : merged;
	}
	if (ts.isTypeReferenceNode(n)) {
		const name = n.typeName.getText(SOURCE);
		if (name === 'Readonly' || name === 'ReadonlyArray') {
			const arg = n.typeArguments?.[0];
			if (!arg) throw new Error(`schemas.ts: ${n.getText(SOURCE)}`);
			const inner = shapeOf(arg);
			return name === 'ReadonlyArray' ? { k: 'array', item: inner } : inner;
		}
		if (name === 'Record') return { k: 'record' };
		const i = INTERFACES.get(name);
		if (i) return members(i.members);
		const a = ALIASES.get(name);
		if (a) return shapeOf(a.type);
	}
	throw new Error(`schemas.ts: the drift test cannot read ${n.getText(SOURCE)}`);
}

/** `GitHubIo[name].body` or `.response` as a shape. */
function ioShape(name: GitHubEndpointName, part: 'body' | 'response'): Shape {
	const io = INTERFACES.get('GitHubIo');
	const prop = io?.members.find((m) => m.name?.getText(SOURCE) === name);
	if (!prop || !ts.isPropertySignature(prop) || !prop.type || !ts.isTypeLiteralNode(prop.type)) {
		throw new Error(`schemas.ts: GitHubIo has no ${name}`);
	}
	const field = prop.type.members.find((m) => m.name?.getText(SOURCE) === part);
	if (!field || !ts.isPropertySignature(field) || !field.type) throw new Error(`${name}.${part}`);
	return shapeOf(field.type);
}

// Shape against schema -----------------------------------------------------------------------------

function typeMatches(shape: Shape, s: Schema): boolean {
	switch (shape.k) {
		case 'string':
			return s.type === 'string';
		case 'number':
			return s.type === 'integer' || s.type === 'number';
		case 'boolean':
			return s.type === 'boolean';
		case 'record':
			return s.type === 'object';
		case 'literal': {
			const t = typeof shape.values[0];
			const ok = t === 'string' ? s.type === 'string' : s.type === 'boolean';
			return ok && (s.enum === undefined || shape.values.every((v) => s.enum?.includes(v)));
		}
		default:
			return false;
	}
}

/** What schemas.ts reads at `path` that the description does not declare, or declares differently. */
function drift(shape: Shape, schema: Schema, path: string): string[] {
	const alts = alternatives(schema);
	if (shape.k === 'union') return shape.of.flatMap((s) => drift(s, schema, path));
	if (shape.k === 'nullable') {
		const out = isNullable(schema)
			? []
			: [`${path}: schemas.ts allows null, the description does not`];
		return [...out, ...drift(shape.of, schema, path)];
	}
	if (shape.k === 'array') {
		const arrays = alts.filter((a) => a.type === 'array' && a.items);
		if (arrays.length === 0) return [`${path}: not an array in the description`];
		const tries = arrays.map((a) => drift(shape.item, a.items as Schema, `${path}[]`));
		return tries.find((t) => t.length === 0) ?? tries[0] ?? [];
	}
	if (shape.k === 'object') {
		const objects = alts.filter((a) => a.type === 'object' || a.properties);
		if (objects.length === 0) return [`${path}: not an object in the description`];
		const out: string[] = [];
		for (const [name, p] of Object.entries(shape.props)) {
			const holders = objects.filter((o) => o.properties?.[name]);
			if (holders.length === 0) {
				out.push(`${path}.${name}: the description has no such field`);
				continue;
			}
			const tries = holders.map((o) =>
				drift(p.shape, o.properties?.[name] as Schema, `${path}.${name}`),
			);
			if (!tries.some((t) => t.length === 0)) out.push(...(tries[0] ?? []));
		}
		return out;
	}
	return alts.some((a) => typeMatches(shape, a))
		? []
		: [`${path}: type differs from the description`];
}

describe('endpoints.ts against the description', () => {
	const names = Object.keys(GITHUB_ENDPOINTS) as GitHubEndpointName[];

	it('the subset holds exactly the operations the provider uses (and the refresh script lists)', () => {
		const used = names
			.map((n) => `${GITHUB_ENDPOINTS[n].method} ${GITHUB_ENDPOINTS[n].path}`)
			.sort();
		expect(Object.keys(OPS).sort()).toEqual(used);
		expect(
			OPERATIONS.map(([m = '', p = '']: string[]) => `${m.toUpperCase()} ${p}`).sort(),
		).toEqual(used);
	});

	it.each(names)('%s: method, path, success status, path and query parameters exist', (name) => {
		const e = GITHUB_ENDPOINTS[name];
		const op = opOf(name);
		for (const status of e.ok) expect(op.statuses, `status ${status}`).toContain(String(status));
		const pathParams = [...e.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
		for (const p of pathParams) {
			expect(
				op.parameters.some((x) => x.name === p && x.in === 'path'),
				`path ${p}`,
			).toBe(true);
		}
		for (const q of e.query) {
			expect(
				op.parameters.some((x) => x.name === q && x.in === 'query'),
				`query ${q}`,
			).toBe(true);
		}
		const sends = e.method === 'POST' || e.method === 'PATCH' || name === 'removeAssignees';
		expect(op.requestBody !== null, 'a request body').toBe(sends);
	});

	it('names the statuses the provider maps to errors', () => {
		expect(opOf('ref').statuses).toEqual(expect.arrayContaining(['404', '409']));
		expect(opOf('updateRef').statuses).toEqual(expect.arrayContaining(['409', '422']));
		expect(opOf('createCommit').statuses).toEqual(expect.arrayContaining(['409']));
		// Issues turned off (410), and what the label's steps take for an answer (src/lib/issues/github.ts).
		for (const n of ['createIssue', 'updateIssue', 'addLabels', 'removeLabel'] as const) {
			expect(opOf(n).statuses, n).toContain('410');
		}
		expect(opOf('createLabel').statuses).toEqual(expect.arrayContaining(['404', '422']));
		expect(opOf('removeLabel').statuses).toContain('404');
	});
});

describe('schemas.ts against the description', () => {
	const names = Object.keys(GITHUB_ENDPOINTS) as GitHubEndpointName[];

	it.each(names)('%s: every response field exists with the same type', (name) => {
		const e = GITHUB_ENDPOINTS[name];
		const schema = opOf(name).responses[String(e.ok[0])];
		expect(schema, 'a JSON response').toBeTruthy();
		expect(drift(ioShape(name, 'response'), schema as Schema, name)).toEqual([]);
	});

	it.each(names.filter((n) => ['POST', 'PATCH'].includes(GITHUB_ENDPOINTS[n].method)))(
		'%s: every request field exists with the same type',
		(name) => {
			const body = opOf(name).requestBody as Schema;
			expect(drift(ioShape(name, 'body'), body, `${name} body`)).toEqual([]);
		},
	);

	it('reads schemas.ts for real: a field the description lacks is reported', () => {
		const shape: Shape = {
			k: 'object',
			props: {
				sha: { shape: { k: 'string' }, optional: false },
				invented: { shape: { k: 'number' }, optional: false },
			},
		};
		const schema = opOf('createBlob').responses['201'] as Schema;
		expect(drift(shape, schema, 'x')).toEqual(['x.invented: the description has no such field']);
		const wrong: Shape = {
			k: 'object',
			props: { sha: { shape: { k: 'number' }, optional: false } },
		};
		expect(drift(wrong, schema, 'x')).toEqual(['x.sha: type differs from the description']);
	});
});

// The fake's responses ------------------------------------------------------------------------------

function validate(v: unknown, s: Schema, path: string, strict: boolean): string[] {
	if (v === null) return isNullable(s) ? [] : [`${path}: null is not allowed`];
	const tries = alternatives(s).map((a) => validateOne(v, a, path, strict));
	return tries.find((t) => t.length === 0) ?? tries[0] ?? [];
}

function validateOne(v: unknown, s: Schema, path: string, strict: boolean): string[] {
	switch (s.type) {
		case 'string':
			return typeof v === 'string' ? [] : [`${path}: not a string`];
		case 'integer':
			return Number.isInteger(v) ? [] : [`${path}: not an integer`];
		case 'number':
			return typeof v === 'number' ? [] : [`${path}: not a number`];
		case 'boolean':
			return typeof v === 'boolean' ? [] : [`${path}: not a boolean`];
		case 'array': {
			if (!Array.isArray(v)) return [`${path}: not an array`];
			return v.flatMap((x, i) => (s.items ? validate(x, s.items, `${path}[${i}]`, strict) : []));
		}
		default: {
			if (typeof v !== 'object' || v === null || Array.isArray(v))
				return [`${path}: not an object`];
			const o = v as Record<string, unknown>;
			const out: string[] = [];
			for (const [k, x] of Object.entries(o)) {
				const p = s.properties?.[k];
				if (p) out.push(...validate(x, p, `${path}.${k}`, strict));
				else if (s.additionalProperties === undefined || s.additionalProperties === false) {
					out.push(`${path}.${k}: not in the description`);
				}
			}
			if (strict)
				for (const r of s.required ?? [])
					if (!(r in o)) out.push(`${path}.${r}: required, missing`);
			return out;
		}
	}
}

/** The fields schemas.ts says are always there must be in the fake's answer. */
function missing(v: unknown, shape: Shape, path: string): string[] {
	if (shape.k === 'nullable') return v === null ? [] : missing(v, shape.of, path);
	if (shape.k === 'union') {
		const objects = shape.of.filter((s) => s.k === 'object');
		return typeof v === 'object' ? objects.flatMap((s) => missing(v, s, path)) : [];
	}
	if (shape.k === 'array') {
		return Array.isArray(v)
			? v.flatMap((x, i) => missing(x, shape.item, `${path}[${i}]`))
			: [`${path}: not an array`];
	}
	if (shape.k !== 'object') return [];
	if (typeof v !== 'object' || v === null) return [`${path}: not an object`];
	const o = v as Record<string, unknown>;
	return Object.entries(shape.props).flatMap(([k, p]) =>
		k in o ? missing(o[k], p.shape, `${path}.${k}`) : p.optional ? [] : [`${path}.${k}: missing`],
	);
}

/** Where the fake's answers are checked for every field the description requires. */
const STRICT: ReadonlySet<GitHubEndpointName> = new Set([
	'branches',
	'ref',
	'commit',
	'tree',
	'blob',
	'createBlob',
	'createTree',
	'createCommit',
	'createRef',
	'updateRef',
	'labels',
	'createLabel',
	'addLabels',
	'removeLabel',
]);

describe('the fake against the description', () => {
	const gh = new FakeGitHub();
	gh.addToken('me', { login: 'me' });
	gh.addToken('app', { login: 'me', kind: 'app' });
	gh.seedRepo({ owner: 'me', name: 'plans', files: { 'plan.tjp': 'x\n', 'inc/a.tji': 'a\n' } });
	gh.addIssue('me/plans', { title: 'One', body: 'text', assignees: ['me'], labels: ['bug'] });
	gh.addIssue('me/plans', { title: 'Two', labels: ['docs', 'bug'], closed: true });
	gh.addIssue('me/plans', { title: 'A pull request', pullRequest: true });
	const P = { owner: 'me', repo: 'plans' };
	const head = gh.head('me/plans') ?? '';
	const tree = gh.repo('me/plans').commit(head)?.tree ?? '';
	const blob = gh.repo('me/plans').flatten(tree).get('plan.tjp')?.sha ?? '';

	const calls: Record<GitHubEndpointName, () => ReturnType<typeof send>> = {
		user: () => send(gh, 'user', {}, { token: 'me' }),
		installations: () => send(gh, 'installations', {}, { token: 'app' }),
		installationRepos: () =>
			send(
				gh,
				'installationRepos',
				{ installation_id: String(gh.installationId('me')) },
				{ token: 'app' },
			),
		userRepos: () => send(gh, 'userRepos', {}, { token: 'me' }),
		branches: () => send(gh, 'branches', P, { token: 'me' }),
		commits: () =>
			send(gh, 'commits', P, { token: 'me', query: { sha: head, path: 'inc', per_page: '30' } }),
		ref: () => send(gh, 'ref', { ...P, ref: 'heads/main' }, { token: 'me' }),
		commit: () => send(gh, 'commit', { ...P, commit_sha: head }, { token: 'me' }),
		tree: () =>
			send(gh, 'tree', { ...P, tree_sha: tree }, { token: 'me', query: { recursive: '1' } }),
		blob: () => send(gh, 'blob', { ...P, file_sha: blob }, { token: 'me' }),
		createBlob: () =>
			send(gh, 'createBlob', P, { token: 'me', body: { content: 'eA==', encoding: 'base64' } }),
		createTree: () =>
			send(gh, 'createTree', P, {
				token: 'me',
				body: {
					base_tree: tree,
					tree: [{ path: 'inc/b.tji', mode: '100644', type: 'blob', sha: blob }],
				},
			}),
		createCommit: () =>
			send(gh, 'createCommit', P, { token: 'me', body: { message: 'm', tree, parents: [head] } }),
		createRef: () =>
			send(gh, 'createRef', P, { token: 'me', body: { ref: 'refs/heads/new', sha: head } }),
		updateRef: () =>
			send(
				gh,
				'updateRef',
				{ ...P, ref: 'heads/main' },
				{ token: 'me', body: { sha: head, force: false } },
			),
		repo: () => send(gh, 'repo', P, { token: 'me' }),
		issues: () => send(gh, 'issues', P, { token: 'me', query: { state: 'all', per_page: '100' } }),
		createIssue: () =>
			send(gh, 'createIssue', P, {
				token: 'me',
				body: { title: 't', body: 'b', assignees: ['me'], labels: ['bug'] },
			}),
		updateIssue: () =>
			send(
				gh,
				'updateIssue',
				{ ...P, issue_number: '1' },
				{ token: 'me', body: { title: 'u', state: 'closed', assignees: ['me'] } },
			),
		issue: () => send(gh, 'issue', { ...P, issue_number: '1' }, { token: 'me' }),
		addAssignees: () =>
			send(
				gh,
				'addAssignees',
				{ ...P, issue_number: '1' },
				{ token: 'me', body: { assignees: ['me'] } },
			),
		removeAssignees: () =>
			send(
				gh,
				'removeAssignees',
				{ ...P, issue_number: '1' },
				{ token: 'me', body: { assignees: ['me'] } },
			),
		assignees: () => send(gh, 'assignees', P, { token: 'me' }),
		labels: () => send(gh, 'labels', P, { token: 'me' }),
		createLabel: () =>
			send(gh, 'createLabel', P, {
				token: 'me',
				body: { name: 'new', color: 'fbca04', description: 'd' },
			}),
		addLabels: () =>
			send(
				gh,
				'addLabels',
				{ ...P, issue_number: '1' },
				{ token: 'me', body: { labels: ['in progress'] } },
			),
		removeLabel: () =>
			send(gh, 'removeLabel', { ...P, issue_number: '2', name: 'Docs' }, { token: 'me' }),
	};

	it.each(Object.keys(GITHUB_ENDPOINTS) as GitHubEndpointName[])(
		'%s answers as described',
		async (name) => {
			const reply = await calls[name]();
			const e = GITHUB_ENDPOINTS[name];
			expect(e.ok).toContain(reply.status);
			const schema = opOf(name).responses[String(reply.status)] as Schema;
			expect(validate(reply.json, schema, name, STRICT.has(name))).toEqual([]);
			expect(missing(reply.json, ioShape(name, 'response'), name)).toEqual([]);
		},
	);

	it('answers its error statuses with the statuses the description lists', async () => {
		gh.seedRepo({ owner: 'me', name: 'fresh', empty: true });
		const e = { owner: 'me', repo: 'fresh' };
		const ref = await send(gh, 'ref', { ...e, ref: 'heads/main' }, { token: 'me' });
		expect(opOf('ref').statuses).toContain(String(ref.status));
		const bad = await send(
			gh,
			'updateRef',
			{ ...P, ref: 'heads/main' },
			{ token: 'me', body: { sha: 'a'.repeat(40), force: false } },
		);
		expect(opOf('updateRef').statuses).toContain(String(bad.status));
	});
});
