// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { EditorView, type Tooltip } from '@codemirror/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editorStrings as S } from '../../strings-editor';
import { createWorkspace, type Workspace } from '../../workspace/workspace';
import { buildIndex } from '../index/build';
import { NO_HINTS } from '../index/hints';
import type { SymbolIndex } from '../index/types';
import type { KeywordDocsSource } from '../syntax/docs';
import { DOCS_WAIT_MS } from './docs-wait';
import { hoverContent, hoverInfo, keywordAtCursor, keywordHoverSource, renderHover } from './hover';
import { workspaceExtensions } from './index';
import { engineDocs, PLAN, slowDocs, TABLE_ONLY, tjpState } from './testing';

const table = (): KeywordDocsSource => TABLE_ONLY;
const fetching = (): KeywordDocsSource => ({ ...TABLE_ONLY, loading: true });
const loaded = (): KeywordDocsSource => ({
	table: TABLE_ONLY.table,
	engine: engineDocs(),
	loading: false,
});

describe('keyword hover', () => {
	const doc = 'resource r "R" {\n  booking t 2026-01-05 +1d\n}\ntask t "T" {\n  effort 5d\n}\n';
	const state = tjpState(doc);
	const at = (word: string): number => doc.indexOf(word) + 2;

	it('shows the table entry at once, resolved in the statement context', () => {
		const info = hoverInfo(state, at('booking'), table);
		expect(info?.kind).toBe('keyword');
		if (info?.kind !== 'keyword') return;
		expect(info.doc.keyword).toBe('booking.resource');
		expect([info.from, info.to]).toEqual([doc.indexOf('booking'), doc.indexOf('booking') + 7]);
		const c = hoverContent(info);
		expect(c.title).toBe('booking');
		expect(c.code).toBe(info.doc.syntax);
		expect(c.body).toBe(info.doc.summary);
		// The docs are not being fetched (none yet, or unavailable): no note that they are coming.
		expect(c.notes).not.toContain(S.hover.docsLoading);
	});

	it('says the full documentation is loading only while it is being fetched', () => {
		const info = hoverInfo(state, at('booking'), fetching);
		if (info?.kind !== 'keyword') throw new Error('expected a keyword');
		expect(hoverContent(info).notes).toContain(S.hover.docsLoading);
	});

	it('shows the engine documentation once it has loaded', () => {
		const info = hoverInfo(state, at('effort'), loaded);
		if (info?.kind !== 'keyword') throw new Error('expected a keyword');
		const c = hoverContent(info);
		expect(c.body).toBe('Full documentation of effort.');
		expect(c.seeAlso).toEqual(['duration', 'length']);
		expect(c.notes).not.toContain(S.hover.docsLoading);
		expect(c.notes).toContain(S.hover.scenarioSpecific);
	});

	it('ignores engine docs of another TaskJuggler version', () => {
		const other = (): KeywordDocsSource => ({
			table: TABLE_ONLY.table,
			engine: engineDocs('3.7.0'),
			loading: false,
		});
		const info = hoverInfo(state, at('effort'), other);
		if (info?.kind !== 'keyword') throw new Error('expected a keyword');
		expect(info.doc.doc).toBeNull();
	});

	it('shows nothing on values, strings and whitespace without an index', () => {
		expect(hoverInfo(state, doc.indexOf('5d') + 1, table)).toBeNull();
		expect(hoverInfo(state, doc.indexOf('"T"') + 1, table)).toBeNull();
		expect(hoverInfo(state, doc.indexOf('t "T"'), table)).toBeNull();
	});
});

describe('keywordAtCursor', () => {
	it('gives the keyword under the cursor, else the one leading the statement', () => {
		const doc = 'task t "T" {\n  effort 5d\n}\n';
		const s = (pos: number): EditorState =>
			tjpState(doc).update({ selection: EditorSelection.cursor(pos) }).state;
		expect(keywordAtCursor(s(doc.indexOf('effort') + 3))?.keyword).toBe('effort');
		expect(keywordAtCursor(s(doc.indexOf('5d') + 1))?.keyword).toBe('effort');
		expect(keywordAtCursor(s(doc.indexOf('"T"')))?.keyword).toBe('task');
		expect(keywordAtCursor(s(doc.length))).toBeNull();
	});
});

describe('id hover', () => {
	let ws: Workspace | null = null;
	let index: SymbolIndex | null = null;
	ws = createWorkspace(
		{ entry: 'plan.tjp', files: { 'plan.tjp': PLAN } },
		{
			extensions: workspaceExtensions({
				docs: table,
				theme: false,
				workspace: () => ws,
				index: () => index,
			}),
		},
	);
	const workspace = ws;
	index = buildIndex(workspace.snapshot(), NO_HINTS);
	const state = (): EditorState => {
		const s = workspace.state('plan.tjp');
		ensureSyntaxTree(s, s.doc.length, 5000);
		return s;
	};

	it('shows the declaration of a referenced task and resource', () => {
		const dep = PLAN.indexOf('depends a') + 'depends '.length;
		const info = hoverInfo(state(), dep, table);
		expect(info).toMatchObject({ kind: 'symbol', of: 'task', id: 'a', name: 'A' });
		if (info?.kind !== 'symbol') return;
		expect(info.decl).toEqual({ file: 'plan.tjp', line: 5, header: 'task a "A"' });
		const c = hoverContent(info);
		expect(c.title).toBe(S.hover.symbolTitle(S.hover.task, 'a', 'A'));
		expect(c.notes).toEqual([S.hover.declaredAt('plan.tjp', 5)]);
		const alloc = PLAN.lastIndexOf('allocate dev') + 'allocate '.length + 1;
		expect(hoverInfo(state(), alloc, table)).toMatchObject({
			kind: 'symbol',
			of: 'resource',
			id: 'dev',
		});
	});

	it('shows a declaration header itself, and nothing in a body', () => {
		expect(hoverInfo(state(), PLAN.indexOf('task b') + 5, table)).toMatchObject({
			kind: 'symbol',
			id: 'b',
		});
		expect(hoverInfo(state(), PLAN.indexOf('  allocate dev') - 1, table)).toBeNull();
	});

	it('gives no id hover while the index is behind the text', () => {
		const s = workspace.state('plan.tjp');
		workspace.commit('plan.tjp', s.update({ changes: { from: 0, insert: '# x\n' } }), 'typing');
		const dep = PLAN.indexOf('depends a') + 'depends '.length + 4;
		expect(hoverInfo(state(), dep, table)).toBeNull();
		index = buildIndex(workspace.snapshot(), NO_HINTS);
		expect(hoverInfo(state(), dep, table)).toMatchObject({ kind: 'symbol', id: 'a' });
	});

	it('reports a reference to an undeclared id', () => {
		const s = workspace.state('plan.tjp');
		const at = s.doc.toString().indexOf('depends a') + 'depends '.length;
		workspace.commit(
			'plan.tjp',
			s.update({ changes: { from: at, to: at + 1, insert: 'zz' } }),
			'typing',
		);
		index = buildIndex(workspace.snapshot(), NO_HINTS);
		const info = hoverInfo(state(), at + 1, table);
		expect(info).toMatchObject({ kind: 'unresolved', of: 'task', written: 'zz' });
		if (info) expect(hoverContent(info).body).toBe(S.hover.unknownTarget('zz'));
	});
});

describe('keyword hover before the docs arrive (ADR-0017)', () => {
	const doc = 'task t "T" {\n  effort 5d\n}\n';
	const effort = doc.indexOf('effort') + 2;
	const summary = (() => {
		const info = hoverInfo(tjpState(doc), effort, table);
		if (info?.kind !== 'keyword') throw new Error('expected a keyword');
		return info.doc.summary;
	})();
	let view: EditorView | null = null;
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		view?.destroy();
		view = null;
		vi.useRealTimers();
	});

	/** The hover source over `doc` with this loader, and the parts of the popup it gives. */
	function hoverWith(fake: ReturnType<typeof slowDocs>) {
		const v = new EditorView({
			state: tjpState(doc, { docs: fake.docs, loadDocs: fake.loadDocs }),
		});
		view = v;
		const source = keywordHoverSource(fake.docs);
		return {
			at: (pos: number) => source(v, pos),
			parts(tip: Tooltip | null): { body: string | null; notes: string[] } {
				if (!tip) throw new Error('expected a tooltip');
				const dom = tip.create(v).dom;
				const text = (sel: string) => [...dom.querySelectorAll(sel)].map((e) => e.textContent);
				return { body: text('.cm-tjp-hover-body')[0] ?? null, notes: text('.cm-tjp-hover-note') };
			},
		};
	}

	it('shows the full doc on the first hover when the docs come within the bound', async () => {
		const fake = slowDocs(DOCS_WAIT_MS - 100);
		const hover = hoverWith(fake);
		const pending = hover.at(effort);
		expect(pending).toBeInstanceOf(Promise);
		expect(fake.loads).toBe(1);
		await vi.advanceTimersByTimeAsync(DOCS_WAIT_MS - 100);
		const shown = hover.parts(await pending);
		expect(shown.body).toBe('Full documentation of effort.');
		expect(shown.notes).not.toContain(S.hover.docsLoading);
		// Once the docs are in, the popup comes at once, with no wait and no new load.
		const again = hover.at(effort);
		expect(again).not.toBeInstanceOf(Promise);
		expect(hover.parts(again as Tooltip | null).body).toBe('Full documentation of effort.');
		expect(fake.loads).toBe(1);
	});

	it('shows the summary with the loading note past the bound', async () => {
		const hover = hoverWith(slowDocs(5_000));
		const pending = Promise.resolve(hover.at(effort));
		let settled = false;
		void pending.then(() => (settled = true));
		await vi.advanceTimersByTimeAsync(DOCS_WAIT_MS - 1);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toBe(true);
		const shown = hover.parts(await pending);
		expect(shown.body).toBe(summary);
		expect(shown.notes).toContain(S.hover.docsLoading);
	});

	it('shows the summary with no note when the docs are unavailable; the next hover retries', async () => {
		const fake = slowDocs(50, 'unavailable');
		const hover = hoverWith(fake);
		const first = hover.at(effort);
		await vi.advanceTimersByTimeAsync(50);
		const shown = hover.parts(await first);
		expect(shown.body).toBe(summary);
		expect(shown.notes).not.toContain(S.hover.docsLoading);
		const next = hover.at(effort);
		expect(fake.loads).toBe(2);
		await vi.advanceTimersByTimeAsync(50);
		expect(hover.parts(await next).notes).not.toContain(S.hover.docsLoading);
	});

	it('neither waits nor loads while the loader rests after a failure; after the rest it retries', async () => {
		const fake = slowDocs(50, 'unavailable', 5_000);
		const hover = hoverWith(fake);
		const first = hover.at(effort);
		await vi.advanceTimersByTimeAsync(50);
		await first;
		for (let i = 0; i < 5; i++) {
			const look = hover.at(effort);
			expect(look).not.toBeInstanceOf(Promise);
			const shown = hover.parts(look as Tooltip | null);
			expect(shown.body).toBe(summary);
			expect(shown.notes).not.toContain(S.hover.docsLoading);
		}
		expect(fake.loads).toBe(1);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(hover.at(effort)).toBeInstanceOf(Promise);
		expect(fake.loads).toBe(2);
	});

	it('puts the loading note last, after the summary and the other notes', () => {
		const info = hoverInfo(tjpState(doc), effort, fetching);
		if (info?.kind !== 'keyword') throw new Error('expected a keyword');
		const c = hoverContent(info);
		expect(c.notes.at(-1)).toBe(S.hover.docsLoading);
		expect(c.notes).toContain(S.hover.scenarioSpecific);
		const dom = renderHover(c, document);
		const order = [...dom.children].map((e) => e.className);
		expect(order.indexOf('cm-tjp-hover-body')).toBeLessThan(order.lastIndexOf('cm-tjp-hover-note'));
		expect(dom.lastElementChild?.textContent).toBe(S.hover.docsLoading);
	});

	it('neither waits nor loads where there is no keyword', () => {
		const fake = slowDocs(5_000);
		const hover = hoverWith(fake);
		expect(hover.at(doc.indexOf('5d') + 1)).toBeNull();
		expect(fake.loads).toBe(0);
	});
});
