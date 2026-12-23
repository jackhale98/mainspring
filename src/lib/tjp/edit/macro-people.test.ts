// SPDX-License-Identifier: GPL-2.0-or-later
// What a macro puts on a task, expanded as TaskJuggler does (native 3.8.4 allocates the same people).
import { describe, expect, it } from 'vitest';
import { HEADER, PEOPLE } from './depth-testing';
import { hiddenPlaces } from './macro-people';
import { setup } from './testing';

/** The text of each place that puts `ana` on a task. */
function places(macros: string, body: string): string[] {
	const s = setup(`${HEADER}${macros}\n${PEOPLE}task a "A" { effort 1d ${body} }\n`);
	return hiddenPlaces(s.ctx, 'ana').map(({ at }) =>
		s.file(at.file).text.sliceString(at.from, at.to),
	);
}

describe('hiddenPlaces', () => {
	it.each([
		['macro m [allocate ana]', '${m}', ['${m}']],
		['macro m [allocate ${1}]', '${m "ana"}', ['${m "ana"}']],
		['macro m [allocate ${1}]', 'allocate bo ${m "cy"}', []],
		['macro m [allocate ${2}]', '${m "ana" "bo"}', []],
		['macro m [allocate bo { alternative ana }]', '${m}', ['${m}']],
		['macro m [allocate bo # not ana\n]', '${m}', []],
		['macro m [allocate bo note "ana"]', '${m}', []],
		['macro m [allocate bo responsible ana]', '${m}', []],
		['macro m [allocate bo { select order } , ana]', '${m}', ['${m}']],
		['macro m [allocate ${n}]\nmacro n [ana]', '${m}', ['${m}']],
		['macro m [purge allocate]', 'allocate ana ${m}', []],
		['macro m [ana]', 'allocate bo, ${m}', ['allocate bo, ${m}']],
		['macro m [bo]', 'allocate ana, ${m}', []],
		['macro m [allocate bo]\nmacro m [allocate ana]', '${m}', ['${m}']],
		['', 'allocate bo, ${gone}', ['allocate bo, ${gone}']],
		['', '${?gone} allocate bo', []],
		['', 'allocate bo ana', ['ana']],
	])('%s, called by %s', (macros, body, want) => {
		expect(places(macros, body)).toEqual(want);
	});

	it('ends where macros call each other', () => {
		const macros = 'macro m [${n}]\nmacro n [${m}]';
		expect(places(macros, 'allocate bo, ${m}')).toEqual(['allocate bo, ${m}']);
		expect(places(macros, '${m}')).toEqual([]);
	});
});
