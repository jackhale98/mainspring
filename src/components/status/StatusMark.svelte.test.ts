// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// The mark of a task's status (StatusMark.svelte) and the marks of the Gantt's name cells
// (gantt-marks.svelte.ts), on a made result: the level is the result's, its name and the newest words
// are the mark's title and accessible name, and each level has its own shape.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { entry, journal } from '../../lib/status/testing';
import { marksOf } from './gantt-marks.svelte';
import StatusMark from './StatusMark.svelte';

const made = journal({ a: 'red', 'a.b': 'red', c: 'yellow' }, [
	entry('a.b', 10, 'red', 'Walls: no permit'),
	entry('c', 10, 'yellow', 'At risk'),
]);

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function mark(task: string): HTMLElement | null {
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(mount(StatusMark, { target, props: { journal: made, task } }));
	flushSync();
	return target.querySelector<HTMLElement>('.status-mark');
}

describe('StatusMark', () => {
	it('names the level and the newest words, a group with those of its subtask', () => {
		expect(mark('a')?.getAttribute('aria-label')).toBe('Need help · Walls: no permit');
		expect(mark('a')?.title).toBe('Need help · Walls: no permit');
		expect(mark('c')?.getAttribute('aria-label')).toBe('At risk');
		expect(mark('c')?.getAttribute('role')).toBe('img');
	});

	it('differs in shape between the levels', () => {
		const shape = (task: string) => mark(task)?.querySelector('svg')?.classList;
		expect(shape('a')).toContain('alert');
		expect(shape('c')).toContain('flag');
	});

	it('draws nothing at the lowest level', () => {
		expect(mark('d')).toBeNull();
		expect(mark('constructor')).toBeNull();
	});
});

describe('the Gantt name cells', () => {
	const rows = (...ids: string[]) =>
		ids
			.map(
				(id) =>
					`<div data-key="task:${id}"><div data-col="name"><span>${id}</span><span class="grip"></span></div></div>`,
			)
			.join('');
	const marked = () =>
		[...document.querySelectorAll('.status-mark')].map((m) =>
			m.closest('[data-key]')?.getAttribute('data-key'),
		);
	const settle = () => new Promise((r) => setTimeout(r));

	it('marks the rows above the lowest level, before the grip, and follows new rows', async () => {
		document.body.innerHTML = rows('a', 'd');
		const stop = marksOf(made, document.body);
		flushSync();
		expect(marked()).toEqual(['task:a']);
		expect(document.querySelector('.status-mark')?.nextElementSibling?.className).toBe('grip');

		document.body.insertAdjacentHTML('beforeend', rows('c'));
		await settle();
		expect(marked()).toEqual(['task:a', 'task:c']);
		document.querySelector('[data-key="task:a"]')?.remove();
		await settle();
		expect(marked()).toEqual(['task:c']);

		stop();
		flushSync();
		await settle();
		expect(marked()).toEqual([]);
	});
});
