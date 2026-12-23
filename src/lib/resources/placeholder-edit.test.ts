// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { setup } from '../tjp/edit/testing';
import { markEdit, placeholderFacts, replaceEdit } from './placeholder-edit';

const plan = setup(`project p "P" 2026-01-05 +1y {
}
flags placeholder
resource open "To hire" { flags placeholder
	resource dev "Developer"
}
resource qa "Tester" { flags placeholder }
resource ana "Ana"
resource ben "Ben"
task a "A" { effort 5d allocate dev }
task b "B" { effort 5d allocate ana { alternative dev } }
task c "C" { effort 5d allocate ana, dev }
`);
const read = { ws: plan.snap, index: plan.index };

describe('placeholderFacts', () => {
	it('counts the tasks, also as an alternative, and offers people before placeholders', () => {
		expect(placeholderFacts(read, 'dev')).toEqual({
			id: 'dev',
			name: 'Developer',
			marked: true,
			from: 'To hire',
			tasks: 3,
			canReplace: true,
			others: [
				{ id: 'ana', name: 'Ana' },
				{ id: 'ben', name: 'Ben' },
				{ id: 'qa', name: 'Tester' },
			],
		});
		expect(placeholderFacts(read, 'qa')).toMatchObject({
			marked: true,
			from: null,
			canReplace: false,
		});
		expect(placeholderFacts(read, 'ana')).toMatchObject({ marked: false, from: null, tasks: 2 });
		expect(placeholderFacts(read, 'nobody')).toBeNull();
		expect(placeholderFacts(read, 'open')).toBeNull();
	});

	it('offers nobody who is declared below one of their tasks', () => {
		const s = setup(`project p "P" 2026-01-05 +1y
resource dev "Developer"
resource ana "Ana"
task a "A" { effort 5d allocate dev }
resource zoe "Zoe"
task b "B" { effort 5d allocate dev, zoe }
`);
		const others = (id: string) =>
			placeholderFacts({ ws: s.snap, index: s.index }, id)?.others.map((p) => p.id);
		expect(others('dev')).toEqual(['ana']);
		expect(others('zoe')).toEqual(['dev', 'ana']);
	});

	it('sends one edit for the mark and one for the swap', () => {
		const f = placeholderFacts(read, 'dev')!;
		expect(markEdit(f, false).intent).toEqual({
			type: 'setResourceFlag',
			resource: 'dev',
			flag: 'placeholder',
			on: false,
		});
		expect(replaceEdit(f, { id: 'ben', name: 'Ben' })).toEqual({
			intent: { type: 'replacePerson', from: 'dev', to: 'ben' },
			label: { text: 'Ben replaces Developer on 3 tasks', approx: false },
		});
	});
});
