// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Hover for TJP (phase-1.md 6.7, 8.2).
 *
 * - On a statement keyword: the engine's full documentation and "see also" once its docs asset
 *   has loaded (and its version matches the table, `engineDocsMatch`); before that the popup waits
 *   for the docs at most `DOCS_WAIT_MS` (docs-wait.ts, ADR-0017) and then shows the committed
 *   table's syntax line and summary, with a note while the docs are still loading. The keyword
 *   is resolved in its statement's context, so `booking` in a resource body shows
 *   'booking.resource'.
 * - On a task or resource id (a declaration header, `depends`, `allocate`, `responsible`,
 *   `managers`, `supplement`) or a macro name: what the index says it is, with the declaration's
 *   file, line and header text. Only while the index describes the text the editor shows
 *   (env.ts `currentIndex`); a stale index gives no id hover rather than a wrong one.
 *
 * `hoverInfo` and `hoverContent` are plain data, so they are tested without a DOM;
 * `renderHover` builds the tooltip. `keywordAtCursor` serves the phone docs sheet (8.1), where
 * hover does not exist.
 */
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, hoverTooltip, type Tooltip } from '@codemirror/view';
import { editorStrings as S } from '../../strings-editor';
import type { WorkspacePath } from '../../../engine/protocol';
import { tjLineOf } from '../lines';
import type { SourceRange, SymbolHit, SymbolIndex } from '../index/types';
import { keywordDoc, type KeywordDocsSource, type KeywordDocView } from '../syntax/docs';
import type { KeywordEntry } from '../syntax/keywords';
import { enclosingStatement, statementHead } from '../tree';
import { keywordEntryOf, keywordNodeAt, treeAt } from './context';
import { docsWithin, waitsForDocs } from './docs-wait';
import { currentIndex, tjpEnv } from './env';

export interface Declaration {
	readonly file: WorkspacePath;
	/** As TaskJuggler counts lines. */
	readonly line: number;
	/** The first line of the declaration header, shortened. */
	readonly header: string;
}

export type HoverInfo =
	| {
			readonly kind: 'keyword';
			readonly from: number;
			readonly to: number;
			readonly doc: KeywordDocView;
	  }
	| {
			readonly kind: 'symbol';
			readonly from: number;
			readonly to: number;
			readonly of: 'task' | 'resource' | 'macro';
			readonly id: string;
			readonly name: string | null;
			readonly decl: Declaration | null;
	  }
	| {
			readonly kind: 'unresolved';
			readonly from: number;
			readonly to: number;
			readonly of: 'task' | 'resource';
			readonly written: string;
	  };

const MAX_HEADER = 120;

function text(state: EditorState): (from: number, to: number) => string {
	return (from, to) => state.sliceDoc(from, to);
}

/** The scoped keyword entry at `pos`, resolved in its statement's context. */
function keywordAt(
	state: EditorState,
	pos: number,
): { entry: KeywordEntry; from: number; to: number } | null {
	const tree = treeAt(state, pos);
	const node = keywordNodeAt(tree, pos);
	if (!node) return null;
	const entry = keywordEntryOf(tree, node, state.facet(tjpEnv).top, text(state));
	return entry ? { entry, from: node.from, to: node.to } : null;
}

/**
 * The keyword entry for the phone docs sheet: the keyword under the cursor, else the keyword
 * that leads the statement around the cursor; null when there is none in the table.
 */
export function keywordAtCursor(state: EditorState): KeywordEntry | null {
	const head = state.selection.main.head;
	const direct = keywordAt(state, head);
	if (direct) return direct.entry;
	const stmt = enclosingStatement(treeAt(state, head).resolveInner(head, -1));
	const kw = stmt ? statementHead(stmt) : null;
	if (!stmt || !kw || kw.name !== 'Keyword') return null;
	return keywordAt(state, kw.from)?.entry ?? null;
}

function declarationOf(state: EditorState, at: SourceRange): Declaration | null {
	const ws = state.facet(tjpEnv).workspace();
	const file = ws?.snapshot().files.get(at.file);
	if (!file) return null;
	const raw = file.text.sliceString(at.from, at.to);
	const first = raw.split(/\r\n|\r|\n/, 1)[0] ?? '';
	const header = first.length > MAX_HEADER ? `${first.slice(0, MAX_HEADER)}…` : first;
	return { file: at.file, line: tjLineOf(file.text, at.from), header };
}

function symbolInfo(state: EditorState, index: SymbolIndex, hit: SymbolHit): HoverInfo | null {
	switch (hit.kind) {
		case 'task':
		case 'resource': {
			if (hit.role !== 'header') return null;
			const sym = hit.kind === 'task' ? index.tasks.get(hit.id) : index.resources.get(hit.id);
			const decl = sym ? declarationOf(state, sym.decl.header) : null;
			return {
				kind: 'symbol',
				from: hit.at.from,
				to: hit.at.to,
				of: hit.kind,
				id: hit.id,
				name: sym?.name ?? null,
				decl,
			};
		}
		case 'reference': {
			const ref = hit.ref;
			if (ref.kind === 'flag') return null;
			const { from, to } = ref.at;
			if (ref.target === null)
				return { kind: 'unresolved', from, to, of: ref.kind, written: ref.written };
			const sym =
				ref.kind === 'task' ? index.tasks.get(ref.target) : index.resources.get(ref.target);
			if (!sym) return { kind: 'unresolved', from, to, of: ref.kind, written: ref.written };
			return {
				kind: 'symbol',
				from,
				to,
				of: ref.kind,
				id: sym.id,
				name: sym.name,
				decl: declarationOf(state, sym.decl.header),
			};
		}
		case 'supplement': {
			if (hit.target === null) return null;
			const sym = hit.of === 'task' ? index.tasks.get(hit.target) : index.resources.get(hit.target);
			if (!sym) return null;
			return {
				kind: 'symbol',
				from: hit.at.from,
				to: hit.at.to,
				of: hit.of,
				id: sym.id,
				name: sym.name,
				decl: declarationOf(state, sym.decl.header),
			};
		}
		case 'macro': {
			const def = index.macros.get(hit.name)?.[0];
			const decl = def ? declarationOf(state, def.statement) : null;
			return {
				kind: 'symbol',
				from: hit.at.from,
				to: hit.at.to,
				of: 'macro',
				id: hit.name,
				name: null,
				decl,
			};
		}
	}
}

/** What to show when hovering `pos`: a keyword's docs or an id's declaration (module comment). */
export function hoverInfo(
	state: EditorState,
	pos: number,
	docs: () => KeywordDocsSource,
): HoverInfo | null {
	const kw = keywordAt(state, pos);
	if (kw) {
		const doc = keywordDoc(docs(), kw.entry.keyword);
		return doc ? { kind: 'keyword', from: kw.from, to: kw.to, doc } : null;
	}
	const index = currentIndex(state);
	const path = state.facet(tjpEnv).path;
	const hit = index ? index.symbolAt(path, pos) : null;
	return index && hit ? symbolInfo(state, index, hit) : null;
}

/** The tooltip's text, by part. */
export interface HoverContent {
	readonly title: string;
	/** A syntax line or the declaration header. */
	readonly code: string | null;
	readonly body: string | null;
	readonly notes: readonly string[];
	readonly seeAlso: readonly string[];
}

const KIND_LABEL = {
	task: S.hover.task,
	resource: S.hover.resource,
	macro: S.hover.macro,
} as const;

export function hoverContent(info: HoverInfo): HoverContent {
	switch (info.kind) {
		case 'keyword': {
			const d = info.doc;
			const notes: string[] = [];
			if (d.scenarioSpecific) notes.push(S.hover.scenarioSpecific);
			// Only while the docs may still come: when they are unavailable the summary is all there is.
			if (d.doc === null && d.loading) notes.push(S.hover.docsLoading);
			return {
				title: d.name,
				code: d.syntax,
				body: d.doc ?? (d.summary || null),
				notes,
				seeAlso: d.seeAlso,
			};
		}
		case 'symbol': {
			const title = S.hover.symbolTitle(KIND_LABEL[info.of], info.id, info.name);
			const notes = info.decl ? [S.hover.declaredAt(info.decl.file, info.decl.line)] : [];
			return { title, code: info.decl?.header ?? null, body: null, notes, seeAlso: [] };
		}
		case 'unresolved':
			return {
				title: S.hover.symbolTitle(KIND_LABEL[info.of], info.written, null),
				code: null,
				body: S.hover.unknownTarget(info.written),
				notes: [],
				seeAlso: [],
			};
	}
}

/** The tooltip DOM (browser only). */
export function renderHover(content: HoverContent, doc: Document): HTMLElement {
	const root = doc.createElement('div');
	root.className = 'cm-tjp-hover';
	const add = (tag: string, cls: string, value: string): HTMLElement => {
		const el = doc.createElement(tag);
		el.className = cls;
		el.textContent = value;
		root.appendChild(el);
		return el;
	};
	add('div', 'cm-tjp-hover-title', content.title);
	if (content.code) add('code', 'cm-tjp-hover-code', content.code);
	if (content.body) add('div', 'cm-tjp-hover-body', content.body);
	for (const n of content.notes) add('div', 'cm-tjp-hover-note', n);
	if (content.seeAlso.length > 0) {
		add('div', 'cm-tjp-hover-note', S.hover.seeAlso(content.seeAlso));
	}
	return root;
}

/** The kind of the last pointer seen over each editor ('mouse', 'touch' or 'pen'). */
const lastPointer = new WeakMap<HTMLElement, string>();

/**
 * True when the last pointer over this editor was a finger or a pen. A tap fires a synthetic
 * mouse event that CodeMirror's hover reads as a hover, and the popup then covers the text being
 * edited; on touch the Docs button shows the same content (`docsAtCursor`) instead (user,
 * 2026-11-16). A mouse or trackpad, an iPad's included, still gets the hover.
 */
export function touchPointer(view: EditorView): boolean {
	const kind = lastPointer.get(view.dom);
	return kind === 'touch' || kind === 'pen';
}

const notePointer = EditorView.domEventHandlers({
	pointerdown: (e, view) => {
		lastPointer.set(view.dom, e.pointerType);
		return false;
	},
	pointermove: (e, view) => {
		lastPointer.set(view.dom, e.pointerType);
		return false;
	},
});

function tooltipOf(view: EditorView, info: HoverInfo): Tooltip {
	const content = hoverContent(info);
	return {
		pos: info.from,
		end: info.to,
		above: true,
		create: () => ({ dom: renderHover(content, view.dom.ownerDocument) }),
	};
}

/**
 * The hover's source: null for touch (`touchPointer`), else the keyword or id popup. An id, or a
 * keyword once the engine's docs are in (or while the loader rests after a failure), is answered
 * at once. A keyword before then is answered
 * with a promise that waits at most `DOCS_WAIT_MS` for the docs (docs-wait.ts): the full doc when
 * they come in time, else the table's summary (with the loading note while they load).
 * CodeMirror drops a pending hover when the pointer moves off the word or the view updates, and
 * asks again after an update, so the state read here is still the view's when the promise is used.
 */
export function keywordHoverSource(
	docs: () => KeywordDocsSource,
): (view: EditorView, pos: number) => Tooltip | null | Promise<Tooltip | null> {
	return (view, pos) => {
		if (touchPointer(view)) return null;
		const state = view.state;
		const info = hoverInfo(state, pos, docs);
		if (!info) return null;
		if (info.kind !== 'keyword' || !waitsForDocs(docs())) return tooltipOf(view, info);
		return docsWithin(docs, state.facet(tjpEnv).loadDocs).then((src) => {
			const settled = hoverInfo(state, pos, () => src);
			return settled ? tooltipOf(view, settled) : null;
		});
	};
}

/** Keyword and id hover (spec 6.7 `keywordHover`); none for touch (`touchPointer`). */
export function keywordHover(docs: () => KeywordDocsSource): Extension {
	return [notePointer, hoverTooltip(keywordHoverSource(docs))];
}
