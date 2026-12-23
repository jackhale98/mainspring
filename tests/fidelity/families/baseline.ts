// SPDX-License-Identifier: GPL-2.0-or-later
// setBaseline, renameBaseline and deleteBaseline (ADR-0026): they change the file beside the plan and
// nothing else, so the plan means what it did.
import '../../../src/lib/tjp/edit/baselines';
import type { EditIntent, IntentType } from '../../../src/lib/tjp/edit/types';
import { FILE_HEAD, printBaseline, type BaselineTask } from '../../../src/lib/baselines/file';
import { baselinesPath, isBaselinesPath } from '../../../src/lib/baselines/path';
import type { Facts, Sem } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Drawn, Family } from './types';

function draw(type: IntentType, f: Facts, rng: Rng): Drawn | null {
	const file = baselinesPath(f.entry);
	if (f.texts[file] !== undefined) return null;
	const tasks: BaselineTask[] = f.tasks.slice(0, 5).map(({ id }, i) => ({
		id,
		name: `T "${i}"`,
		start: 29_500_000 + i,
		end: i ? 29_600_000 : null,
	}));
	if (tasks.length === 0) return null;
	const at = 29_000_000;
	const one = (id: string, name: string): readonly string[] =>
		printBaseline({ id, name, at, tasks });
	const text = `${[...FILE_HEAD(f.entry), ...one('b1', 'First'), ...one('b2', 'Second')].join('\n')}\n`;
	const files = { [file]: rng.chance(0.3) && type === 'setBaseline' ? '' : text };
	if (type === 'setBaseline') {
		if (files[file] && rng.chance(0.2))
			return {
				files,
				intent: { type, name: ' first', at, tasks },
				mustRefuse: ['id-collision'],
			};
		return { files, intent: { type, name: 'Approved \\ "in March"', at, tasks } };
	}
	const id = rng.pick(['b1', 'b2']);
	if (type === 'deleteBaseline') return { files, intent: { type, id } };
	return type === 'renameBaseline' ? { files, intent: { type, id, name: 'Third "3"' } } : null;
}

export const baselineFamily: Family = {
	name: 'baseline',
	types: ['setBaseline', 'renameBaseline', 'deleteBaseline'],
	draw: (type, f, _sem, rng, aim) => (aim ? null : draw(type, f, rng)),
	region: (_intent: EditIntent) => (c) => isBaselinesPath(c.file),
	expect: (sem): Sem => sem,
};
