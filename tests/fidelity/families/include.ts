// SPDX-License-Identifier: GPL-2.0-or-later
// addInclude (phase-4.md 21, "New file"): the case adds a `.tji` file to the workspace (as
// `Workspace.addFile` does; harness.ts `loadWorkspace`) and the intent includes it from the entry.
// The oracle, written from section 21 and TaskJuggler's path rules, not from include-add.ts:
// - one insertion in the entry, of `include "<name>"` on a line of its own (blank lines and the
//   indentation around it aside), the name relative to the entry's directory;
// - 'people' ("People and settings"): after the project header and before the first top-level
//   statement after it that is not an `include`; 'tasks': after the entry's last statement;
// - the model: the file's declarations are read. Its name says what it holds: `empty`, `notes` (a
//   comment), or `added` (a flag declaration for 'people', a top-level task for 'tasks').
// One draw in eight names a file that is already included: a no-op.
import type { EditIntent, IncludeKind } from '../../../src/lib/tjp/edit/types';
import type { Facts, Sem } from '../gen/facts';
import type { Rng } from '../gen/rng';
import type { Change, Family } from './types';

export const ADDED_TASK = 'fid_added';
export const ADDED_FLAG = 'fid_added';

const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/** The name TaskJuggler resolves from `from`'s directory to `to` (independent of paths.ts). */
function relative(from: string, to: string): string {
	const a = dirOf(from) === '' ? [] : dirOf(from).split('/');
	const b = to.split('/');
	let i = 0;
	while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
	return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

/** The text of a drawn file, from its name (module comment). */
export function addedText(path: string, kind: IncludeKind, eol: string): string {
	if (path.endsWith('notes.tji'))
		return `# ${kind === 'people' ? 'People and settings' : 'Tasks'}${eol}`;
	if (!path.endsWith('added.tji')) return '';
	return kind === 'people'
		? `flags ${ADDED_FLAG}${eol}`
		: `task ${ADDED_TASK} "Added" {${eol}  duration 1d${eol}}${eol}`;
}

const fold = (p: string): string => p.toLowerCase();

function drawPath(f: Facts, rng: Rng, kind: IncludeKind): string | null {
	const dir = dirOf(f.entry);
	const near = dir === '' ? '' : `${dir}/`;
	const folder = rng.pick([near, `${near}parts/`, 'shared/']);
	const what = rng.pick(['empty', 'notes', 'added']);
	const path = `${folder}${kind}-${what}.tji`;
	const taken = Object.keys(f.texts).map(fold);
	const clash = taken.some((t) => t === fold(path) || t.startsWith(`${fold(path)}/`));
	return clash ? null : path;
}

const eolOf = (text: string): string => (/\r\n/.test(text) ? '\r\n' : '\n');

export const includeFamily: Family = {
	name: 'include',
	types: ['addInclude'],
	draw(_type, f, sem, rng, aim) {
		if (aim || !f.project || f.project.block.file !== f.entry) return null;
		// The added task or flag must be new to the plan.
		if (f.byId.has(ADDED_TASK) || sem.flags.includes(ADDED_FLAG)) return null;
		const kind: IncludeKind = rng.chance(0.5) ? 'people' : 'tasks';
		const included = Object.keys(f.texts).filter((p) => p !== f.entry && p.endsWith('.tji'));
		if (included.length > 0 && rng.chance(0.125)) {
			return { intent: { type: 'addInclude', file: rng.pick(included), kind } };
		}
		const file = drawPath(f, rng, kind);
		if (!file) return null;
		const text = addedText(file, kind, eolOf(f.texts[f.entry] ?? ''));
		return { intent: { type: 'addInclude', file, kind }, files: { [file]: text } };
	},
	region(intent: EditIntent, f: Facts) {
		if (intent.type !== 'addInclude') return [];
		const text = f.texts[f.entry] ?? '';
		const tops = f.topElems[f.entry] ?? [];
		const project = f.project;
		const line = new RegExp(
			`^(\\r\\n|\\r|\\n)*[ \\t]*include ${JSON.stringify(relative(f.entry, intent.file))}(\\r\\n|\\r|\\n)*$`,
		);
		let from: number;
		let to: number;
		if (intent.kind === 'tasks') {
			from = tops[tops.length - 1]?.to ?? 0;
			to = text.length;
		} else {
			from = project?.block.to ?? 0;
			const next = tops.find((e) => e.from >= from && e.key !== 'include');
			to = next ? next.start : text.length;
		}
		return (c: Change) =>
			c.file === f.entry && c.from === c.to && c.from >= from && c.to <= to && line.test(c.insert);
	},
	expect(sem: Sem, _f: Facts, intent: EditIntent): Sem {
		if (intent.type !== 'addInclude' || !intent.file.endsWith('added.tji')) return sem;
		const out = structuredClone(sem);
		if (intent.kind === 'people') out.flags = [...out.flags, ADDED_FLAG];
		else {
			out.tasks.push({
				id: ADDED_TASK,
				parent: null,
				name: 'Added',
				attrs: { duration: ['1d'] },
				flags: [],
				responsible: [],
				allocate: [],
			});
		}
		return out;
	},
};
