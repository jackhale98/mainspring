// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The plan's custom fields in the details (phase-5.md release 6): the attributes its `extend`
 * declares for tasks or people, each with what is written for this one, or what it takes from its
 * group where the attribute is inherited. The app's own Issue and GitHub fields are left out where
 * the details show them already. Lazy (the details' depth chunk).
 */
import { dateText } from './rows';
import type { Edit } from './edit';
import { ISSUE, LOGIN } from '../issues/links';
import { fieldStrings as T } from '../strings-details';
import type { CustomValue } from '../tjp/edit/types';
import type { CustomAttribute, PropertyKind, SourceRange, SymbolIndex } from '../tjp/index';
import { readBefore } from '../tjp/index/flag-of';

export type CustomType = CustomValue['type'];

export interface CustomField {
	readonly of: PropertyKind;
	readonly id: string;
	/** Whose they are, by name. */
	readonly who: string;
	readonly attr: string;
	/** The plan's own name for it. */
	readonly name: string;
	readonly type: CustomType;
	/** The text, number or date as written, or a link's address; empty for none. */
	readonly value: string;
	/** A link's label, kept when its address changes. */
	readonly label: string | null;
	/** The group it comes from. */
	readonly from: { readonly name: string; readonly at: SourceRange } | null;
	/** Where it is to be edited instead. */
	readonly textOnly: { readonly at: SourceRange; readonly perScenario: boolean } | null;
	/** The row's value; empty when the plan says nothing. */
	readonly summary: string;
}

const TYPES: readonly string[] = ['text', 'richtext', 'number', 'date', 'reference'];

const symbols = (index: SymbolIndex, of: PropertyKind) =>
	of === 'task' ? index.tasks : index.resources;

/**
 * The last statement that writes it on this one, for every scenario: TaskJuggler's choice. With `until`,
 * the last one read before it: a task takes what its group has when it is declared, not what follows.
 */
const useOf = (index: SymbolIndex, a: CustomAttribute, owner: string, until?: SourceRange) =>
	index.customAttributeUses
		.filter(
			(u) =>
				u.scope === a.scope &&
				u.owner === owner &&
				u.name === a.id &&
				(u.scenario === null || u.scenario === index.scenarios[0]?.id) &&
				(!until || readBefore(index, u.statement, until)),
		)
		.pop();

function summaryOf(type: CustomType, value: string, label: string | null): string {
	if (value === '') return '';
	if (type === 'date') return dateText(value);
	return type === 'reference' && label !== null ? label : value.replace(/\s+/g, ' ').trim();
}

function field(index: SymbolIndex, a: CustomAttribute, id: string): CustomField {
	const sym = symbols(index, a.scope).get(id);
	let use = useOf(index, a, id);
	let from: CustomField['from'] = null;
	let child = sym;
	while (!use && a.inherit && child && child.parent !== null) {
		const group = symbols(index, a.scope).get(child.parent);
		use = useOf(index, a, child.parent, child.decl.header);
		if (use) from = { name: group?.name ?? child.parent, at: use.statement };
		child = group;
	}
	const v = use?.value ?? null;
	const value = v === null ? '' : v.type === 'reference' ? v.url : v.text;
	const label = v?.type === 'reference' ? (v.label ?? null) : null;
	const textOnly = a.scenarioSpecific
		? { at: a.statement, perScenario: true }
		: use && v === null
			? { at: use.statement, perScenario: false }
			: null;
	return {
		of: a.scope,
		id,
		who: sym?.name ?? id,
		attr: a.id,
		name: a.name ?? a.id,
		type: a.type as CustomType,
		value,
		label,
		from,
		textOnly,
		summary: textOnly ? T.custom.written : summaryOf(a.type as CustomType, value, label),
	};
}

/**
 * The fields of a task or a person, in the order the plan declares them. `shown` names what the
 * details already have a field for: the Issue of a task, the GitHub name of a person.
 */
export function customFields(
	index: SymbolIndex,
	of: PropertyKind,
	id: string,
	shown: { readonly issue?: boolean; readonly login?: boolean } = {},
): CustomField[] {
	const own = new Set<string>();
	if (shown.issue) own.add(`task ${ISSUE.id}`);
	if (shown.login) own.add(`resource ${LOGIN.id}`);
	// A name declared twice is one field.
	const seen = new Set<string>();
	return index.customAttributes
		.filter((a) => a.scope === of && TYPES.includes(a.type) && !own.has(`${of} ${a.id}`))
		.filter((a) => !seen.has(a.id) && seen.add(a.id))
		.map((a) => field(index, a, id));
}

/** The edit for what was typed or picked; empty takes the value away. Null when nothing changes. */
export function customEdit(f: CustomField, typed: string): Edit | null {
	const text = f.type === 'richtext' ? typed : typed.trim();
	if (text === f.value) return null;
	const value: CustomValue | null =
		text === ''
			? null
			: f.type === 'reference'
				? { type: 'reference', url: text, ...(f.label === null ? {} : { label: f.label }) }
				: { type: f.type, text };
	return {
		intent: { type: 'setCustomAttr', kind: f.of, id: f.id, attr: f.attr, value },
		label: {
			text: value === null ? T.custom.cleared(f.who, f.name) : T.custom.set(f.who, f.name),
			approx: false,
		},
	};
}
