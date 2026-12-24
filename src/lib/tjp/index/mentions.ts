// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Mentions of a task or resource id in text the edit API cannot fix: macro bodies and opaque
 * statements (5.4 References). The scan is conservative: the full id, or `!` or `.` followed by
 * the local id, counts, at word boundaries, wherever it occurs in such a range (strings and
 * comments included).
 *
 * `NAMELESS` statements are left out of the ranges (scan.ts): a status note (`journalentry`) names a
 * person after `author` and nothing else, accounts and money name accounts (rule_journalEntryAttributes,
 * rule_accountAttributes, rule_chargeSetItem). What is inside one has a range of its own, so `author bob`
 * is still found, as a person. One with a macro call in it is kept whole: the grammar reads a call after
 * `chargeset dev` as a part of it, and the call can name anything.
 */
import type { TextOnly } from '../text-only';
import type { WorkspaceSnapshot } from '../../workspace/workspace';
import type { FileFacts } from './facts';
import type { PropertyKind } from './types';

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const NAMELESS = /^(\w+:)?(jour|alert|flags|sum|det|bal|charge|cred|agg|account\s)/;

export function mentionPattern(kind: PropertyKind, id: string): RegExp {
	const local = kind === 'task' ? id.slice(id.lastIndexOf('.') + 1) : id;
	const full = `(?<![\\w.!]${kind === 'task' ? '|^author\\s+' : ''})${escape(id)}`;
	const rel = `[!.]${escape(local)}`;
	return new RegExp(`(?:${full}|${rel})(?!\\w)`, 'g');
}

export function findMentions(
	ws: WorkspaceSnapshot,
	facts: Iterable<FileFacts>,
	kind: PropertyKind,
	id: string,
): TextOnly[] {
	const re = mentionPattern(kind, id);
	const out: TextOnly[] = [];
	for (const f of facts) {
		const doc = ws.files.get(f.file.path)?.text;
		if (!doc) continue;
		for (const span of f.opaque) {
			const text = doc.sliceString(span.at.from, span.at.to);
			re.lastIndex = 0;
			for (let m = re.exec(text); m; m = re.exec(text)) {
				const from = span.at.from + m.index;
				out.push({
					reason: span.reason,
					at: { file: f.file.path, from, to: from + m[0].length },
					within: null,
				});
			}
		}
	}
	return out;
}
