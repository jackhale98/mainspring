// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// Issues inside the Work view (WorkView, IssuesView), over the fake GitHub: its keys are its own, its controls
// stay when another repository's plan opens, and what is typed is not lost to a refusal.
import { IDBFactory } from 'fake-indexeddb';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { issuesRig, REPO, type IssuesRig } from '../../lib/issues/testing/issues-rig';
import type { AppState } from '../../lib/state/app.svelte';
import type { SymbolIndex } from '../../lib/tjp/index';
import { setup } from '../../lib/tjp/edit/testing';
import type { GitHubLocation } from '../../lib/storage/types';
import { workStrings } from '../../lib/strings-work';
import { issueStrings as S } from '../../lib/strings-issues';
import WorkView from './WorkView.svelte';

const box = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('../../lib/storage/github/github-shared', () => ({ githubClient: () => box.client }));

let r: IssuesRig;
let view: ReturnType<typeof mount> | null = null;
let location = $state.raw<GitHubLocation | null>(null);
let plan = $state('p1');
let serial = $state(1);
const selectTask = vi.fn();

const find = <T extends HTMLElement>(css: string): T | null => document.querySelector<T>(css);
const head = (n: number) => find(`[data-card="${n}"] .head`);
const key = (k: string): void => {
	document.activeElement?.dispatchEvent(
		new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
	);
	flushSync();
};

let index = $state.raw<SymbolIndex | null>(null);

async function open(layout: 'list' | 'board', text: SymbolIndex | null = null): Promise<void> {
	index = text;
	localStorage.setItem('mainspring.work.issues.p1', layout);
	const app = {
		get planLocation() {
			return location;
		},
		get planKey() {
			return plan;
		},
		get openSerial() {
			return serial;
		},
		run: null,
		get index() {
			return index;
		},
		emptyPlan: false,
		readOnly: false,
		ganttFilter: '',
		inspector: { view: null, sheetHeight: 0 },
		selectTask,
	} as unknown as AppState;
	view = mount(WorkView, {
		target: document.body,
		props: { app, phone: true, active: true, ondetails: undefined, setBar: () => undefined },
	});
	// The view is a lazy chunk: the first one is compiled here.
	await vi.waitFor(() => expect(head(1)).not.toBeNull(), { timeout: 10_000 });
}

beforeEach(async () => {
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe(): void {}
			unobserve(): void {}
			disconnect(): void {}
		},
	);
	vi.stubGlobal('matchMedia', () => ({ matches: true }));
	vi.stubGlobal('CSS', { escape: (x: string) => x });
	Element.prototype.scrollIntoView = () => undefined;
	const idb = new IDBFactory();
	vi.stubGlobal('indexedDB', idb);
	r = await issuesRig({ idb });
	box.client = r.client;
	r.gh.seedRepo({ owner: 'octo', name: 'other', private: true, files: { 'a.tjp': 'x\n' } });
	r.gh.addIssue(REPO, { title: 'a' });
	r.gh.addIssue(REPO, { title: 'b' });
	r.gh.addIssue(REPO, { title: 'c', labels: ['in progress'] });
	r.gh.addIssue('octo/other', { title: 'z' });
	for (const p of ['p1', 'p2']) localStorage.setItem(`mainspring.work.${p}`, 'issues');
	location = r.loc(r.account);
	plan = 'p1';
	selectTask.mockReset();
});
afterEach(async () => {
	if (view) await unmount(view);
	view = null;
	document.body.innerHTML = '';
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe('Issues in the Work view', () => {
	it('has keys of its own: they select no task, and stay in the column', async () => {
		await open('board');
		const todo = [...document.querySelectorAll<HTMLElement>('[data-group="todo"] .head')];
		todo.at(-1)!.focus();
		key('ArrowDown');
		expect(document.activeElement).toBe(todo.at(-1));
		key('Enter');
		expect(document.querySelectorAll('.row.open')).toHaveLength(1);
		expect(selectTask).not.toHaveBeenCalled();
	});

	it('says when an issue and its task disagree, and offers an issue to the plan once', async () => {
		const link = (n: number): string => `Issue "https://github.com/${REPO}/issues/${n}"`;
		const { index } =
			setup(`project p "P" 2026-01-05 +6m { extend task { reference Issue "Issue" } }
task a "A" { duration 1d ${link(4)} complete 60 }
task b "B" { duration 1d ${link(2)} complete 100 }
`);
		expect(r.gh.addIssue(REPO, { title: 'd', closed: true })).toBe(4);
		await open('board', index);
		const press = (n: number): string => {
			head(n)!.click();
			flushSync();
			return find(`[data-card="${n}"] .plan`)?.textContent ?? '';
		};
		expect(press(4)).toContain(S.plan.closed(4, 60));
		expect(press(2)).toContain(S.plan.stillOpen(2));
		expect(find('[data-card="2"] .plan .add')).toBeNull();
		expect(press(3)).toContain(S.plan.add);
	});

	it('keeps an open form while the issue moves, without a group the plan has no more', async () => {
		const text = (group: string): SymbolIndex =>
			setup(`project p "P" 2026-01-05 +6m\n${group}task b "B" { duration 1d }\n`).index;
		await open('list', text('task g "G" { task a "A" { duration 1d } }\n'));
		head(1)!.click();
		flushSync();
		const size = (): HTMLInputElement => find<HTMLInputElement>('form input[inputmode="decimal"]')!;
		const where = (): HTMLSelectElement | undefined =>
			[...document.querySelectorAll<HTMLSelectElement>('form select')].find((s) =>
				[...s.options].some((o) => o.value === ''),
			);
		find('.plan .add')!.click();
		flushSync();
		size().value = '7';
		size().dispatchEvent(new Event('input', { bubbles: true }));
		where()!.value = 'g';
		where()!.dispatchEvent(new Event('change', { bubbles: true }));
		flushSync();
		// Start: the row is made again in another group.
		const before = size();
		[...document.querySelectorAll<HTMLButtonElement>('.row.open button')]
			.find((b) => b.textContent?.trim() === workStrings.move.doing)!
			.click();
		await vi.waitFor(() => expect(document.contains(before)).toBe(false));
		await vi.waitFor(() => expect(size().value).toBe('7'));
		expect(where()!.value).toBe('g');
		// The only group is deleted: the form offers none, and says nothing of it.
		index = text('');
		flushSync();
		expect(where()).toBeUndefined();
		expect(size().value).toBe('7');
	});

	it('keeps its controls when a plan of another repository opens', async () => {
		await open('list');
		location = { ...r.loc(r.account), repo: 'other' };
		plan = 'p2';
		serial++;
		await vi.waitFor(() => expect(find('[data-card] .name')?.textContent).toBe('z'));
		expect(find(`[aria-label="${S.toBoard}"]`)).not.toBeNull();
		expect(find(`[aria-label="${S.refresh}"]`)).not.toBeNull();
	});

	it('keeps what was typed when it is refused, and gives the focus back when it ends', async () => {
		await open('list');
		head(1)!.focus();
		if (find('.row.open') === null) key('Enter');
		find('[data-edit="text"]')!.click();
		await vi.waitFor(() => expect(document.activeElement?.tagName).toBe('TEXTAREA'));
		const area = find<HTMLTextAreaElement>('textarea')!;
		area.value = 'a long text';
		area.dispatchEvent(new Event('input', { bubbles: true }));
		r.gh.failNext({ endpoint: 'updateIssue', status: 403 });
		area.form!.requestSubmit();
		await vi.waitFor(() => expect(find('[role="alert"]')).not.toBeNull());
		expect(find<HTMLTextAreaElement>('textarea')?.value).toBe('a long text');
		area.focus();
		key('Escape');
		await vi.waitFor(() => expect(document.activeElement).toBe(find('[data-edit="text"]')));
		expect(find('textarea')).toBeNull();
	});
});
