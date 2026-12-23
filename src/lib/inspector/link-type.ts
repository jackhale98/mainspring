// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The type of a link (phase-5.md release 6): which types can be chosen, the intent for one, and the
 * type the text gives it. TaskJuggler has no start-to-finish link: it is listed and cannot be chosen.
 * Lazy (the details' depth chunk): importing this module registers `setLinkEnds`.
 */
import { fieldStrings as T } from '../strings-details';
import type { WorkspaceSnapshot } from '../workspace/workspace';
import { depOnEnd } from '../tjp/edit/dep-orphans';
import '../tjp/edit/link-ends';
import type { SymbolIndex } from '../tjp/index';
import type { Edit } from './edit';
import type { LinkFact, LinkType } from './links';

/** The ends a type binds: `from` the predecessor's, `to` the successor's. */
const ENDS = {
	'finish-start': { from: 'end', to: 'start' },
	'start-start': { from: 'start', to: 'start' },
	'finish-finish': { from: 'end', to: 'end' },
} as const;

export const LINK_TYPES: readonly LinkType[] = [
	'finish-start',
	'start-start',
	'finish-finish',
	'start-finish',
];

/** The choices of the select. */
export const linkTypeOptions = (): { value: LinkType; label: string; disabled: boolean }[] =>
	LINK_TYPES.map((value) => ({
		value,
		label: T.dependency.type[value],
		disabled: value === 'start-finish',
	}));

/**
 * The type the text gives a link, which is what the select shows: the schedule's is the last good
 * one, and after a change that does not schedule it would show the type before. A link the text does
 * not write for all scenarios (a macro's) keeps the schedule's.
 */
export function textLinkType(ws: WorkspaceSnapshot, index: SymbolIndex, l: LinkFact): LinkType {
	const top = index.scenarios[0]?.id ?? null;
	const site = l.ref.sites.find(
		(s) => s.textOnly === null && (s.scenario === null || s.scenario === top),
	);
	if (!site || !index.isFor(ws)) return l.type;
	const onEnd = depOnEnd(ws, site);
	if (site.form === 'depends') return onEnd ? 'finish-start' : 'start-start';
	return onEnd ? 'finish-finish' : 'finish-start';
}

/** The edit that gives a link this type; null for one that cannot be chosen. */
export function linkTypeEdit(l: LinkFact, type: LinkType): Edit | null {
	if (type === 'start-finish') return null;
	return {
		intent: { type: 'setLinkEnds', task: l.succ, target: l.pred, ...ENDS[type] },
		label: {
			text: T.dependency.typeSet(l.predName, l.succName, T.dependency.type[type]),
			approx: false,
		},
	};
}
