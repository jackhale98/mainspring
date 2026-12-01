// SPDX-License-Identifier: GPL-2.0-or-later
// The two-device gate spec, first version (phase-4.md 16.1; T7): two browser contexts with separate
// storage, device A (the project's device) and device B (`newDevice()`), open one three-file plan in
// nested folders from the one fake GitHub, and edit it.
// - Clean: A changes the effort of X and commits; B, offline, adds a person to X and a task in an
//   included file, commits (queued), goes online and syncs: the merge is clean and attribute-level
//   in X, B's app schedules the merged text and commits a merge commit with both parents; A pulls.
// - Conflict: both change X's effort; B's sync finds one attribute conflict, Take theirs is chosen
//   (through `?hooks=sync`, until T16's conflict view), B commits the merge, A pulls.
// - Blocked: A deletes task T, B adds a dependency of X on T: the merge is clean text but does not
//   schedule, so the commit is blocked with the engine error pinned to X; B removes the dependency
//   in the text and commits; A pulls.
// Each case ends with a valid schedule (ok, no error) equal to the oracle's (the wasm engine in this
// process on the expected text) and both devices holding byte-identical files equal to the fake's.
// The per-project results go to test-results/sync-two-devices.json. Driven through `?hooks=sync`
// (sync-hook.ts): T14 part two's Commit sheet and T16's conflict view will replace it.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { bootNodeEngine } from '../../engine/golden/run-wasm.mjs';
import type { ScheduleResult } from '../../src/engine/protocol';
import { edited } from '../../src/lib/sync/merge-testing';
import type { SyncHook } from '../../src/lib/sync/sync-hook';
import type { EditIntent } from '../../src/lib/tjp/edit/types';
import type { GitHubLocation } from '../../src/lib/storage/types';
import { expect, test, type Device } from './lib/fixtures';

const TOKEN_A = 'SECRET-e2e-sync-a-41c9';
const TOKEN_B = 'SECRET-e2e-sync-b-7d02';
const REPO = 'octo/plans';
const DIR = 'plans/demo';

const PLAN = [
	'project demo "Demo" 2027-01-04 +3m',
	'include "people/team.tji"',
	'task x "X" {',
	'  effort 3d',
	'  allocate dev',
	'}',
	'task t "T" {',
	'  effort 2d',
	'  allocate dev',
	'}',
	'include "work/phase1/tasks.tji"',
	'',
].join('\n');
const TEAM = 'resource dev "Dev"\nresource qa "QA"\n';
const TASKS =
	'task phase1 "Phase 1" {\n  task build "Build" {\n    effort 2d\n    allocate qa\n  }\n}\n';
const FILES = {
	'plan.tjp': PLAN,
	'people/team.tji': TEAM,
	'work/phase1/tasks.tji': TASKS,
};
const A_EFFORT: EditIntent = { type: 'setAttr', task: 'x', attr: 'effort', value: '5d' };
const DOCS: EditIntent = {
	type: 'addTask',
	parent: 'phase1',
	index: 1,
	id: 'docs',
	name: 'Docs',
	attrs: [['duration', '1d']],
};

type W = { readonly __mainspringSync: SyncHook };
type Engine = Awaited<ReturnType<typeof bootNodeEngine>>;
let engine: Promise<Engine> | null = null;
let revision = 0;

/** The oracle: the wasm engine in this process (as in Phase 3's gate). */
async function oracle(files: Record<string, string>): Promise<ScheduleResult> {
	engine ??= bootNodeEngine({ log: () => {} });
	return (await engine).schedule({ files, entry: 'plan.tjp', revision: ++revision, options: {} });
}

/** What the oracle and the app must agree on: every task's dates and people per scenario. */
const meaning = (tasks: ScheduleResult['tasks']) =>
	tasks.map((t) => [
		t.id,
		Object.fromEntries(
			Object.entries(t.scenarios).map(([s, v]) => [s, [v.start, v.end, v.allocated]]),
		),
	]);

const sha = (files: Record<string, string>) =>
	createHash('sha256')
		.update(
			Object.keys(files)
				.sort()
				.map((p) => `${p}\0${files[p]}\0`)
				.join(''),
		)
		.digest('hex');

/** Calls the hook's method `name` in `page` with `args` (plain data both ways). */
function call<K extends keyof SyncHook>(
	page: Page,
	name: K,
	...args: SyncHook[K] extends (...a: infer A) => unknown ? A : never
): Promise<SyncHook[K] extends (...a: never[]) => infer R ? Awaited<R> : never> {
	return page.evaluate(
		([n, a]) => {
			const h = (window as unknown as W).__mainspringSync as unknown as Record<
				string,
				(...x: unknown[]) => unknown
			>;
			return h[n]!(...a);
		},
		[name, args] as const,
	) as never;
}

/** Opens the plan from the fake GitHub on `page`, signed in with `token`; its location. */
async function open(page: Page, token: string): Promise<GitHubLocation> {
	await page.goto('/app?hooks=sync');
	await page.waitForFunction(() => '__mainspringSync' in window);
	const account = await call(page, 'signInWithToken', token);
	expect(account).not.toBeNull();
	const loc: GitHubLocation = {
		kind: 'github',
		account: account!,
		owner: 'octo',
		repo: 'plans',
		branch: 'main',
		dir: DIR,
	};
	expect(await call(page, 'openGitHub', loc)).toBe(true);
	await expect.poll(() => call(page, 'ready'), { timeout: 30_000 }).toBe(true);
	await expect
		.poll(() => call(page, 'status').then((s) => s?.kind), { timeout: 30_000 })
		.toBe('saved');
	return loc;
}

const edit = (page: Page, intent: unknown) => call(page, 'edit', intent as never);
const texts = (page: Page) => call(page, 'texts');
const status = (page: Page) => call(page, 'status');

/** The fake's files under the plan's folder, as text. */
function remote(github: { files(repo: string, o: { dir: string }): Record<string, Buffer> }) {
	return Object.fromEntries(
		Object.entries(github.files(REPO, { dir: DIR })).map(([p, b]) => [p, b.toString('utf8')]),
	);
}

interface CaseResult {
	readonly case: string;
	readonly mergedSha256: string;
	readonly ok: boolean;
	readonly oracleEqual: boolean;
	readonly mergeParents: number;
	readonly statusesB: readonly string[];
}
const results: CaseResult[] = [];

test.describe('two devices (16.1)', () => {
	test.describe.configure({ mode: 'serial' });
	test.setTimeout(180_000);

	let b: Device;
	test.beforeEach(async ({ github, newDevice }) => {
		github.addToken(TOKEN_A, { login: 'octo' });
		github.addToken(TOKEN_B, { login: 'octo' });
		github.seedRepo({
			owner: 'octo',
			name: 'plans',
			files: Object.fromEntries(Object.entries(FILES).map(([p, t]) => [`${DIR}/${p}`, t])),
		});
		b = await newDevice();
	});

	/** Both devices hold the fake's files, and the schedule is valid and the oracle's. */
	async function settle(
		page: Page,
		github: Parameters<typeof remote>[0],
		name: string,
		expected: Record<string, string>,
		parents: number,
		seenB: readonly string[],
	) {
		// The merge the edit API gives, made in this process from the two sides' edits (M4): the
		// remote and both devices hold exactly its bytes, and the oracle schedules it.
		const want = remote(github);
		expect(want).toEqual(expected);
		expect(await texts(page)).toEqual(want);
		expect(await texts(b.page)).toEqual(want);
		const checked = await call(b.page, 'checked');
		expect(checked?.ok).toBe(true);
		expect(checked?.errors).toEqual([]);
		expect(checked?.files).toEqual(want);
		const o = await oracle(want);
		expect(o.ok).toBe(true);
		const equal = JSON.stringify(meaning(o.tasks)) === JSON.stringify(meaning(checked!.tasks));
		expect(equal).toBe(true);
		results.push({
			case: name,
			mergedSha256: sha(want),
			ok: checked!.ok,
			oracleEqual: equal,
			mergeParents: parents,
			statusesB: seenB,
		});
	}

	test('clean: attribute-level merge, a merge commit from B, A pulls', async ({ page, github }) => {
		await open(page, TOKEN_A);
		await open(b.page, TOKEN_B);
		await call(b.page, 'watch');
		// A: effort of X, committed.
		expect(await edit(page, A_EFFORT)).toBe('applied');
		expect(await call(page, 'save')).toMatchObject({ kind: 'synced', pushed: 1 });
		const afterA = github.head(REPO);
		// B, offline: a person on X and a task in the included file, committed into the queue.
		await b.page.context().setOffline(true);
		expect(await edit(b.page, { type: 'addAllocation', task: 'x', resource: 'qa' })).toBe(
			'applied',
		);
		expect(await edit(b.page, DOCS)).toBe('applied');
		expect(await call(b.page, 'save')).toMatchObject({ kind: 'queued', why: 'offline' });
		expect(await status(b.page)).toMatchObject({ kind: 'queued', why: 'offline', writes: 1 });
		// Online: the sync merges with A's commit and makes the merge commit itself.
		await b.page.context().setOffline(false);
		await expect.poll(() => status(b.page).then((s) => s?.kind), { timeout: 60_000 }).toBe('saved');
		const head = github.head(REPO)!;
		const merge = github.repo(REPO).commit(head)!;
		expect(merge.parents).toHaveLength(2);
		expect(merge.parents[1]).toBe(afterA);
		const merged = remote(github);
		expect(merged['plan.tjp']).toContain('effort 5d');
		expect(merged['plan.tjp']).toMatch(/allocate dev(, qa|\n\s+allocate qa)/);
		expect(merged['work/phase1/tasks.tji']).toContain('task docs "Docs"');
		// A pulls.
		expect(await call(page, 'sync')).toMatchObject({ kind: 'synced', pulled: true });
		const expected = edited(
			FILES,
			A_EFFORT,
			{ type: 'addAllocation', task: 'x', resource: 'qa' },
			DOCS,
		);
		await settle(
			page,
			github,
			'clean',
			expected,
			merge.parents.length,
			await call(b.page, 'statuses'),
		);
	});

	test('conflict: one attribute conflict, Take theirs, the merge committed', async ({
		page,
		github,
	}) => {
		await open(page, TOKEN_A);
		await open(b.page, TOKEN_B);
		expect(await edit(page, A_EFFORT)).toBe('applied');
		expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
		expect(await edit(b.page, { type: 'setAttr', task: 'x', attr: 'effort', value: '8d' })).toBe(
			'applied',
		);
		await call(b.page, 'watch');
		expect(await call(b.page, 'save')).toEqual({ kind: 'conflict', conflicts: 1 });
		const conflicts = (await call(b.page, 'conflicts'))!;
		expect(conflicts).toHaveLength(1);
		expect(conflicts[0]).toMatchObject({
			ours: 'effort 8d',
			theirs: 'effort 5d',
			base: 'effort 3d',
		});
		expect(conflicts[0]!.subject).toMatchObject({ kind: 'attribute', attr: 'effort' });
		expect(await status(b.page)).toEqual({ kind: 'conflict', conflicts: 1 });
		expect(await call(b.page, 'resolve', [{ conflict: conflicts[0]!.id, take: 'theirs' }])).toEqual(
			{ kind: 'merged', commit: true },
		);
		expect(await call(b.page, 'save')).toMatchObject({ kind: 'synced', pushed: 1 });
		const merge = github.repo(REPO).commit(github.head(REPO)!)!;
		expect(merge.parents).toHaveLength(2);
		expect(remote(github)['plan.tjp']).toContain('effort 5d');
		// A pulls the merge commit; its text is A's own (theirs was taken), so nothing changes there.
		expect(await call(page, 'sync')).toMatchObject({ kind: 'synced', pushed: 0 });
		// Theirs taken: A's text.
		await settle(
			page,
			github,
			'conflict',
			edited(FILES, A_EFFORT),
			merge.parents.length,
			await call(b.page, 'statuses'),
		);
	});

	test('blocked: a dependency on a deleted task blocks the commit until the text is fixed', async ({
		page,
		github,
	}) => {
		await open(page, TOKEN_A);
		await open(b.page, TOKEN_B);
		expect(await edit(page, { type: 'deleteTask', task: 't' })).toBe('applied');
		expect(await call(page, 'save')).toMatchObject({ kind: 'synced' });
		expect(await edit(b.page, { type: 'addDepends', task: 'x', target: 't' })).toBe('applied');
		await call(b.page, 'watch');
		const o = await call(b.page, 'save');
		expect(o?.kind).toBe('blocked');
		const pinned = o?.kind === 'blocked' ? o.errors : [];
		expect(pinned.length).toBeGreaterThan(0);
		// The engine's error, pinned to the dependency in X (plan.tjp line 5, `depends !t`).
		expect(pinned.map((e) => [e.messageId, e.file, e.line])).toEqual([
			['task_depend_unknown', 'plan.tjp', 5],
		]);
		expect(await status(b.page)).toMatchObject({ kind: 'blocked' });
		const heads = github.history(REPO).length;
		expect((await call(b.page, 'save', { anyway: true }))?.kind).toBe('blocked');
		expect(github.history(REPO)).toHaveLength(heads);
		// B removes the dependency in the text.
		await call(b.page, 'replaceText', 'plan.tjp', '  depends !t\n', '');
		expect(await call(b.page, 'save')).toMatchObject({ kind: 'synced', pushed: 1 });
		const merge = github.repo(REPO).commit(github.head(REPO)!)!;
		expect(merge.parents).toHaveLength(2);
		// B's text is A's again (the dependency removed), so A's pull changes nothing there.
		expect(await call(page, 'sync')).toMatchObject({ kind: 'synced', pushed: 0 });
		// The dependency removed: A's text, T deleted.
		const expected = edited(FILES, { type: 'deleteTask', task: 't' });
		await settle(
			page,
			github,
			'blocked',
			expected,
			merge.parents.length,
			await call(b.page, 'statuses'),
		);
	});

	// Per project in a file of its own (workers end apart), then all of them in one (16.1 evidence).
	test.afterAll(async ({}, info) => {
		const dir = path.join('test-results', 'sync-two-devices');
		fs.mkdirSync(dir, { recursive: true });
		const mine = { at: new Date().toISOString(), cases: results.splice(0) };
		fs.writeFileSync(path.join(dir, `${info.project.name}.json`), JSON.stringify(mine));
		const all: Record<string, unknown> = {};
		for (const f of fs.readdirSync(dir).sort()) {
			if (f.endsWith('.json'))
				all[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
		}
		fs.writeFileSync('test-results/sync-two-devices.json', `${JSON.stringify(all, null, '\t')}\n`);
	});
});
