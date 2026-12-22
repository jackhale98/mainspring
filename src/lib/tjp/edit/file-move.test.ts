// SPDX-License-Identifier: GPL-2.0-or-later
// moveToFile (phase-4.md 38, "Move to file…"): the place in a file the plan reads, a new file with
// its include line, supplements for what is inside something else, the text's own layout, and what
// the reading order refuses. The engine's side is file-move.engine.test.ts.
import { describe, expect, it } from 'vitest';
import { applyEdit, applyIntent, undoEdit } from './apply';
import { setup, textsAfter } from './testing';
import type { EditResult } from './types';
import type { PropertyKind } from '../index';

type Files = Record<string, string>;
const H = 'project p "P" 2026-01-05 +2m\n';

function run(files: Files, kind: PropertyKind, id: string, file: string): EditResult {
	const s = setup(files);
	return applyIntent(s.snap, s.index, { type: 'moveToFile', kind, id, file });
}
function after(files: Files, kind: PropertyKind, id: string, file: string): Files {
	const s = setup(files);
	const r = applyIntent(s.snap, s.index, { type: 'moveToFile', kind, id, file });
	return textsAfter(s.snap, r);
}
/** The refusal, with the text it points at. */
function why(files: Files, kind: PropertyKind, id: string, file: string): [string, ...string[]] {
	const r = run(files, kind, id, file);
	if (r.status !== 'refused') return [r.status];
	return [r.reason, ...r.at.map((a) => (files[a.file] ?? '').slice(a.from, a.to))];
}

describe('moveToFile into a file the plan reads', () => {
	it('puts a task after the last task there, with its comments and that file’s layout', () => {
		const files = {
			'plan.tjp':
				H +
				'include "x.tji"\n\n# about b\ntask b "B" {\n\ttask c "C" {\n\t\tduration 1d\n\t}\n} # end b\n\ntask d "D"\n',
			'x.tji': 'task a "A" {\r\n  duration 1d\r\n}\r\n',
		};
		expect(after(files, 'task', 'b', 'x.tji')).toEqual({
			'plan.tjp': H + 'include "x.tji"\n\ntask d "D"\n',
			'x.tji':
				'task a "A" {\r\n  duration 1d\r\n}\r\n\r\n# about b\r\ntask b "B" {\r\n  task c "C" {\r\n    duration 1d\r\n  }\r\n} # end b\r\n',
		});
	});

	it('puts a person before the first task when the file declares nobody', () => {
		const files = {
			'plan.tjp': H + 'resource r "R" {\n  email "r@example.org"\n}\ninclude "x.tji"\n',
			'x.tji': '# Work\n\ntask a "A" {\n  effort 1d\n  allocate r\n}\n',
		};
		expect(after(files, 'resource', 'r', 'x.tji')).toEqual({
			'plan.tjp': H + 'include "x.tji"\n',
			'x.tji':
				'# Work\n\nresource r "R" {\n  email "r@example.org"\n}\n\ntask a "A" {\n  effort 1d\n  allocate r\n}\n',
		});
	});

	it('keeps a comment at the top of the file apart from the block', () => {
		const files = {
			'plan.tjp': H + 'include "x.tji"\nresource r "R"\n',
			'x.tji': '# People\n',
		};
		expect(after(files, 'resource', 'r', 'x.tji')['x.tji']).toBe('# People\n\nresource r "R"\n');
	});

	it('writes a supplement for a task inside another, and reuses it for the next one', () => {
		const files = {
			'plan.tjp':
				H +
				'task a "A" {\n  task b "B" { duration 1d }\n  task c "C" { duration 1d }\n}\ninclude "x.tji"\n',
			'x.tji': '',
		};
		const one = after(files, 'task', 'a.b', 'x.tji');
		expect(one).toEqual({
			'plan.tjp': H + 'task a "A" {\n  task c "C" { duration 1d }\n}\ninclude "x.tji"\n',
			'x.tji': 'supplement task a {\n  task b "B" { duration 1d }\n}\n',
		});
		const two = after(one, 'task', 'a.c', 'x.tji');
		expect(two['x.tji']).toBe(
			'supplement task a {\n  task b "B" { duration 1d }\n  task c "C" { duration 1d }\n}\n',
		);
		// Back again: the parent's own body, and the supplement goes with its last task.
		const back = after(after(two, 'task', 'a.b', 'plan.tjp'), 'task', 'a.c', 'plan.tjp');
		expect(back).toEqual(files);
	});

	it('keeps a supplement that has a comment of its own', () => {
		const files = {
			'plan.tjp': H + 'task a "A" {\n  task c "C" { duration 1d }\n}\ninclude "x.tji"\n',
			'x.tji': '# The rest\nsupplement task a {\n  task b "B" { duration 1d }\n}\n',
		};
		expect(after(files, 'task', 'a.b', 'plan.tjp')['x.tji']).toBe(
			'# The rest\nsupplement task a {\n}\n',
		);
	});

	it('moves a member of a group with a supplement of the group', () => {
		const files = {
			'plan.tjp':
				H +
				'resource g "G" {\n  resource r "R"\n  resource s "S"\n}\ninclude "x.tji"\ntask a "A" { effort 1d allocate s }\n',
			'x.tji': 'flags f\n',
		};
		expect(after(files, 'resource', 's', 'x.tji')['x.tji']).toBe(
			'flags f\n\nsupplement resource g {\n  resource s "S"\n}\n',
		);
	});

	it('is one undo step that restores both files', () => {
		const files = { 'plan.tjp': H + 'include "x.tji"\ntask b "B"\n', 'x.tji': 'task a "A"\n' };
		const s = setup(files);
		const r = applyIntent(s.snap, s.index, {
			type: 'moveToFile',
			kind: 'task',
			id: 'b',
			file: 'x.tji',
		});
		if (r.status !== 'edit') throw new Error(r.reason);
		const done = applyEdit(s.workspace, r.edit);
		if (done === 'stale') throw new Error('stale');
		const undo = undoEdit(done, s.workspace.snapshot());
		expect(undo && s.workspace.apply(undo)).toBe('applied');
		const now = s.workspace.snapshot().files;
		expect(Object.fromEntries([...now].map(([p, f]) => [p, f.text.toString()]))).toEqual(files);
		expect(r.edit.select?.file).toBe('x.tji');
	});
});

describe('moveToFile into a new file', () => {
	it('writes the include line in the block’s own place', () => {
		const files = {
			'plan.tjp': H + 'resource r "R"\n\n# team\nresource s "S" {\n  rate 10\n}\n\ntask a "A"\n',
			'parts/people.tji': '',
		};
		expect(after(files, 'resource', 's', 'parts/people.tji')).toEqual({
			'plan.tjp': H + 'resource r "R"\n\ninclude "parts/people.tji"\n\ntask a "A"\n',
			'parts/people.tji': '# team\nresource s "S" {\n  rate 10\n}\n',
		});
	});

	it('writes it after the task the block was in, and a CRLF plan stays one', () => {
		const files = {
			'plan.tjp': (
				H + 'task a "A" {\n  task b "B" {\n    duration 1d\n  }\n}\ntask z "Z"\n'
			).replaceAll('\n', '\r\n'),
			'x.tji': '',
		};
		expect(after(files, 'task', 'a.b', 'x.tji')).toEqual({
			'plan.tjp': (H + 'task a "A" {\n}\ninclude "x.tji"\ntask z "Z"\n').replaceAll('\n', '\r\n'),
			'x.tji': 'supplement task a {\r\n  task b "B" {\r\n    duration 1d\r\n  }\r\n}\r\n',
		});
	});

	it('refuses a file that is not included and not blank', () => {
		const files = { 'plan.tjp': H + 'task a "A"\n', 'x.tji': 'task b "B"\n' };
		expect(why(files, 'task', 'a', 'x.tji')[0]).toBe('unsupported-form');
	});
});

describe('moveToFile answers', () => {
	it('is a no-op in the same file, and knows its targets', () => {
		const files = { 'plan.tjp': H + 'include "x.tji"\ntask a "A"\n', 'x.tji': '' };
		expect(run(files, 'task', 'a', 'plan.tjp')).toEqual({ status: 'noop', reason: 'already-set' });
		expect(why(files, 'task', 'nope', 'x.tji')).toEqual(['unknown-target']);
		expect(why(files, 'task', 'a', 'gone.tji')).toEqual(['unknown-target']);
		expect(why({ ...files, 'other.tjp': '' }, 'task', 'a', 'other.tjp')[0]).toBe('invalid-value');
	});

	it('refuses files read under a prefix, in the header, or twice', () => {
		const pre = {
			'plan.tjp': H + 'task a "A"\ntask b "B" { duration 1d }\ninclude "x.tji" { taskprefix a }\n',
			'x.tji': 'task c "C"\n',
		};
		expect(why(pre, 'task', 'b', 'x.tji')[0]).toBe('unsupported-form');
		const head = {
			'plan.tjp': 'project p "P" 2026-01-05 +2m {\n  include "x.tji"\n}\ntask b "B"\n',
			'x.tji': 'timezone "UTC"\n',
		};
		expect(why(head, 'task', 'b', 'x.tji')[0]).toBe('unsupported-form');
		const twice = { 'plan.tjp': H + 'include "x.tji"\ninclude "x.tji"\ntask b "B"\n', 'x.tji': '' };
		expect(why(twice, 'task', 'b', 'x.tji')[0]).toBe('shared-declaration');
	});
});

describe('moveToFile and the reading order', () => {
	const people = (between: string, r = 'resource r "R"'): Files => ({
		'plan.tjp': H + `include "x.tji"\n${between}\n${r}\ntask a "A" { effort 1d allocate r }\n`,
		'x.tji': 'resource q "Q"\n',
	});

	it.each([
		'leaves holiday "H" 2026-01-06',
		'vacation "H" 2026-01-06',
		'limits { dailymax 2h }',
		'rate 100',
	])('keeps a person after %s', (s) => {
		expect(why(people(s), 'resource', 'r', 'x.tji')).toEqual(['reading-order', s]);
		// The same setting before both places is no reason.
		const f = people('flags f');
		const same = { ...f, 'plan.tjp': (f['plan.tjp'] ?? '').replace(H, `${H}${s}\n`) };
		expect(run(same, 'resource', 'r', 'x.tji').status).toBe('edit');
	});

	it('refuses a person who would come after a task that needs them', () => {
		const files = {
			'plan.tjp': H + 'resource r "R"\ntask a "A" { effort 1d allocate r }\ninclude "x.tji"\n',
			'x.tji': '',
		};
		expect(why(files, 'resource', 'r', 'x.tji')).toEqual(['unfixable-reference', 'r']);
	});

	it('refuses what the block uses when it is declared in between', () => {
		const flag = people('flags f', 'resource r "R" { flags f }');
		expect(why(flag, 'resource', 'r', 'x.tji')).toEqual(['unfixable-reference', 'f']);
		const shift = people('shift s "S" { }', 'resource r "R" { shifts s }');
		expect(why(shift, 'resource', 'r', 'x.tji')[0]).toBe('unfixable-reference');
		const account = {
			'plan.tjp':
				H +
				'include "x.tji"\naccount k "K" { account l "L" }\ntask a "A" { duration 1d chargeset l }\n',
			'x.tji': '',
		};
		expect(why(account, 'task', 'a', 'x.tji')[0]).toBe('unfixable-reference');
		const macro = {
			'plan.tjp': H + 'include "x.tji"\nmacro m [duration 1d]\ntask a "A" { ${m} }\n',
			'x.tji': '',
		};
		expect(why(macro, 'task', 'a', 'x.tji')[0]).toBe('reading-order');
	});

	it('refuses a report that names the task before it is read', () => {
		const files = {
			'plan.tjp':
				H + 'task a "A" { duration 1d }\ntaskreport "r" { taskroot a }\ninclude "x.tji"\n',
			'x.tji': '',
		};
		expect(why(files, 'task', 'a', 'x.tji')[0]).toBe('unfixable-reference');
	});

	const nested = (tail: string): Files => ({
		'plan.tjp':
			H +
			`resource r "R"\ntask a "A" {\n  task b "B" { duration 1d }\n  task c "C" { duration 1d }\n  ${tail}\n}\ninclude "x.tji"\n`,
		'x.tji': '',
	});
	it.each(['priority 700', 'allocate r', 'start 2026-01-07', 'purge allocate', 'responsible r'])(
		'refuses when the parent says %s after the task',
		(s) => {
			expect(why(nested(s), 'task', 'a.b', 'x.tji')).toEqual(['reading-order', s]);
		},
	);
	it.each(['note "later"', 'complete 10', 'charge 100 onend'])('allows %s there', (s) => {
		expect(run(nested(s), 'task', 'a.b', 'x.tji').status).toBe('edit');
	});

	it('refuses past a macro call at the top level, which can hold anything', () => {
		const f = people('macro m [rate 5]\n${m}');
		expect(why(f, 'resource', 'r', 'x.tji')[0]).toBe('reading-order');
	});

	it('refuses a file read before the parent', () => {
		const files = {
			'plan.tjp':
				H +
				'include "x.tji"\ntask a "A" { task b "B" { duration 1d } task c "C" { duration 1d } }\n',
			'x.tji': '',
		};
		expect(why(files, 'task', 'a.b', 'x.tji')[0]).toBe('unfixable-reference');
	});
});
