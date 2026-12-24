// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What "Status" opens (StatusBody.svelte): the notes of the text newest first, three of them until the
// rest are asked for, a note that only the text can change, a read-only tab, and the edit a new note
// sends: the level the task has now, the first line as the headline, the date from the project.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../lib/state/app.svelte';
import { statusStrings as S } from '../../lib/strings-status';
import { setup } from '../../lib/tjp/edit/testing';
import StatusBody from './StatusBody.svelte';

const note = (date: string, headline: string, more = '') =>
	`  journalentry ${date} "${headline}" { alert red ${more} }\n`;
const plan = (body: string, head = '') =>
	`project x "X" 2026-01-05 +2y {\n  timezone "UTC"\n}\n${head}resource bob "Bob"\ntask a "A" {\n  effort 1d\n${body}}\n`;

// jsdom has none.
Element.prototype.scrollIntoView = () => {};

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function show(text: string, o: { readOnly?: boolean; scheduled?: boolean; answer?: string } = {}) {
	const s = setup(text);
	const dispatch = vi.fn(async (intent: unknown) => ({ status: o.answer ?? 'applied', intent }));
	const showInText = vi.fn();
	const project = {
		start: '2026-01-05T00:00:00Z',
		end: '2028-01-05T00:00:00Z',
		timezone: 'UTC',
		timingResolutionMin: 60,
	};
	const app = {
		index: s.index,
		workspace: { snapshot: () => s.snap },
		run:
			o.scheduled === false
				? null
				: { lastGood: { result: { project }, workspaceVersion: s.snap.version } },
		readOnly: o.readOnly ?? false,
		edits: { dispatch, flush: vi.fn() },
		planKey: 'x',
		zones: undefined,
		shell: { showInText },
		selectTask: vi.fn(),
	};
	const target = document.createElement('div');
	document.body.append(target);
	mounted.push(
		mount(StatusBody, { target, props: { app: app as unknown as AppState, task: 'a' } }),
	);
	flushSync();
	const headlines = () => [...target.querySelectorAll('.headline')].map((h) => h.textContent);
	const button = (name: string) =>
		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
	const radio = (value: string) => target.querySelector<HTMLInputElement>(`[value="${value}"]`);
	const field = () => target.querySelector('textarea');
	return { target, headlines, button, radio, field, dispatch, showInText };
}

const four = ['01', '02', '03', '04'].map((d) => note(`2026-02-${d}`, `Note ${d}`)).join('');

describe('StatusBody', () => {
	it('lists three notes, newest first, and the rest on demand', () => {
		const v = show(plan(four));
		expect(v.headlines()).toEqual(['Note 04', 'Note 03', 'Note 02']);
		v.button(S.showAll(4))?.click();
		flushSync();
		expect(v.headlines()).toEqual(['Note 04', 'Note 03', 'Note 02', 'Note 01']);
	});

	it('adds a note at the level the task has now, the first line as its headline', async () => {
		const v = show(plan(note('2026-02-01', 'Stuck')));
		expect(v.radio('red')?.checked).toBe(true);
		const field = v.field()!;
		field.value = 'Still stuck\nWaiting.';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		v.button(S.add)?.click();
		await vi.waitFor(() => expect(v.dispatch).toHaveBeenCalled());
		expect(v.dispatch.mock.calls[0]?.[0]).toMatchObject({
			type: 'addStatusNote',
			task: 'a',
			note: { headline: 'Still stuck', details: 'Waiting.', alert: 'red', author: null },
		});
	});

	it('uses the level’s name for a note without words', async () => {
		const v = show(plan(''));
		v.radio('yellow')?.click();
		flushSync();
		v.button(S.add)?.click();
		await vi.waitFor(() => expect(v.dispatch).toHaveBeenCalled());
		expect(v.dispatch.mock.calls[0]?.[0]).toMatchObject({
			note: { headline: S.level.yellow, alert: 'yellow', details: null },
		});
	});

	it.each([
		['refused', true],
		['noop', false],
		['applied', false],
	])('after a change that is %s the words stay: %s', async (answer, stays) => {
		const v = show(plan(note('2026-02-01', 'Stuck')), { answer });
		v.target.querySelector<HTMLButtonElement>('[data-more]')?.click();
		flushSync();
		[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
			.find((b) => b.textContent?.trim() === S.change)
			?.click();
		flushSync();
		const field = v.target.querySelector<HTMLTextAreaElement>('li textarea')!;
		field.value = 'Moving again';
		field.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		v.button(S.save)?.click();
		await vi.waitFor(() => expect(v.dispatch).toHaveBeenCalled());
		await new Promise((r) => setTimeout(r));
		flushSync();
		const left = v.target.querySelector<HTMLTextAreaElement>('li textarea');
		expect(left?.value).toBe(stays ? 'Moving again' : undefined);
	});

	it('offers the levels a plan names itself', () => {
		const own = 'alertlevels ok "All fine" "#00ff00", bad "Stuck" "#ff0000"';
		const v = show(plan('').replace('"UTC"', `"UTC"\n  ${own}`));
		expect([...v.target.querySelectorAll('label')].map((l) => l.textContent?.trim())).toEqual([
			'All fine',
			'Stuck',
		]);
	});

	it('says that only the text can change a note a macro writes, and leads there', () => {
		const written = '  journalentry 2026-02-01 "Shared" { ${level} }\n';
		const v = show(plan(written, 'macro level [ alert red ]\n'));
		expect(v.target.textContent).toContain(S.locked);
		expect(v.target.querySelector('[data-more]')).toBeNull();
		v.button(S.showInText)?.click();
		expect(v.showInText).toHaveBeenCalled();
	});

	it('has no form and no actions in a read-only tab', () => {
		const v = show(plan(four), { readOnly: true });
		expect(v.field()).toBeNull();
		expect(v.target.querySelector('[data-more]')).toBeNull();
		expect(v.headlines()).toHaveLength(3);
	});

	it('waits for a schedule before a note can be dated', () => {
		const v = show(plan(''), { scheduled: false });
		expect(v.field()).toBeNull();
		expect(v.target.textContent).toContain(S.notScheduled);
	});
});
