// SPDX-License-Identifier: GPL-2.0-or-later
// The link type's choices and what the edit writes for each (link-type.ts).
import { describe, expect, it } from 'vitest';
import { applyIntent } from '../tjp/edit/apply';
import { setup, textsAfter } from '../tjp/edit/testing';
import { linkTypeEdit, linkTypeOptions, textLinkType } from './link-type';
import type { LinkFact, LinkType } from './links';

const HEAD = 'project p "P" 2026-01-05 +10w\nresource ana "Ana"\n';
const A = 'task a "A" {\n  effort 3d\n  allocate ana\n}\n';
const B = 'task b "B" {\n  effort 2d\n  allocate ana\n  depends !a\n}\n';

const link = (type: LinkType): LinkFact => ({
	pred: 'a',
	succ: 'b',
	predName: 'A',
	succName: 'B',
	type,
	gap: null,
	state: 'declared',
	editable: true,
	ref: { pred: 'a', succ: 'b', state: 'declared', sites: [] },
});

function written(text: string, to: LinkType): string {
	const e = linkTypeEdit(link('finish-start'), to);
	if (!e) return 'not offered';
	const s = setup(text);
	const r = applyIntent(s.snap, s.index, e.intent);
	if (r.status !== 'edit') return `${r.status} ${r.reason}`;
	return textsAfter(s.snap, r)['plan.tjp'] as string;
}

describe('link type', () => {
	it('lists the four types and offers no start-to-finish', () => {
		expect(linkTypeOptions().map((o) => [o.label, o.disabled])).toEqual([
			['Finish to start', false],
			['Start to start', false],
			['Finish to finish', false],
			['Start to finish', true],
		]);
		expect(linkTypeEdit(link('finish-start'), 'start-finish')).toBeNull();
	});

	it('writes start-to-start on the depends, and finish-to-finish in the predecessor', () => {
		expect(written(HEAD + A + B, 'start-start')).toContain('depends !a { onstart }');
		const ff = written(HEAD + A + B, 'finish-finish');
		expect(ff).toContain('precedes !b { onend }');
		expect(ff).not.toContain('depends');
		expect(written(HEAD + A + B, 'finish-start')).toBe('noop already-set');
	});

	it('reads the type the text gives, over that of an older schedule', () => {
		const forms = [
			['depends !a', 'finish-start'],
			['depends !a { onstart }', 'start-start'],
		] as const;
		for (const [written, type] of forms) {
			const s = setup(HEAD + A + B.replace('depends !a', written));
			const sites = s.index.dependencies;
			const l = { ...link('finish-finish'), ref: { ...link('finish-start').ref, sites } };
			expect(textLinkType(s.snap, s.index, l)).toBe(type);
		}
		const s = setup(HEAD + A.replace('effort 3d', 'effort 3d\n  precedes !b { onend }') + B);
		const sites = s.index.dependencies.filter((d) => d.form === 'precedes');
		const l = { ...link('finish-start'), ref: { ...link('finish-start').ref, sites } };
		expect(textLinkType(s.snap, s.index, l)).toBe('finish-finish');
		// Nothing written that it can read: the schedule's.
		expect(textLinkType(s.snap, s.index, link('start-start'))).toBe('start-start');
	});

	it('names the link in the undo entry', () => {
		expect(linkTypeEdit(link('finish-start'), 'start-start')?.label.text).toBe(
			'Link from A to B: Start to start',
		);
	});
});
