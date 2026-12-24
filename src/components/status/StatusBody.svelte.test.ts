// @vitest-environment jsdom
// SPDX-License-Identifier: GPL-2.0-or-later
// What "Status" opens (StatusBody.svelte): the notes of the text newest first, three of them until the
// rest are asked for, a note that only the text can change, a read-only tab, and the edit a new note
// sends: the level the task has now, the first line as the headline, the date from the project. And the
// words that are not sent yet: they are never lost, and never saved over another note.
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

// jsdom has neither.
Element.prototype.scrollIntoView = () => {};
globalThis.matchMedia ??= (() => ({ matches: false })) as unknown as typeof matchMedia;

const mounted: Array<ReturnType<typeof mount>> = [];
afterEach(() => {
	for (const m of mounted.splice(0)) void unmount(m);
	document.body.innerHTML = '';
});

function show(text: string, o: { readOnly?: boolean; scheduled?: boolean; answer?: string } = {}) {
	/** The text now, and the task that is shown. */
	let s = $state.raw(setup(text));
	let task = $state('a');
	const dispatch = vi.fn(async (intent: unknown) => ({ status: o.answer ?? 'applied', intent }));
	const showInText = vi.fn();
	const project = {
		start: '2026-01-05T00:00:00Z',
		end: '2028-01-05T00:00:00Z',
		timezone: 'UTC',
		timingResolutionMin: 60,
	};
	const app = {
		get index() {
			return s.index;
		},
		workspace: { snapshot: () => s.snap },
		run: o.scheduled === false ? null : { lastGood: { result: { project }, workspaceVersion: 0 } },
		readOnly: o.readOnly ?? false,
		edits: { dispatch, flush: vi.fn() },
		planKey: 'x',
		zones: undefined,
		shell: { showInText },
		selectTask: vi.fn(),
	};
	const target = document.createElement('div');
	document.body.append(target);
	const props = {
		app: app as unknown as AppState,
		get task() {
			return task;
		},
	};
	const open = () => {
		mounted.push(mount(StatusBody, { target, props }));
		flushSync();
	};
	open();
	const headlines = () => [...target.querySelectorAll('.headline')].map((h) => h.textContent);
	const button = (name: string) =>
		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
	const radio = (value: string) => target.querySelector<HTMLInputElement>(`[value="${value}"]`);
	const field = () => target.querySelector('textarea');
	/** The field of the new note, and of the note that is being changed. */
	const fresh = () => target.querySelector<HTMLTextAreaElement>('.new:not([hidden]) textarea');
	const changing = () => target.querySelector<HTMLTextAreaElement>('li textarea');
	const type = (el: HTMLTextAreaElement | null, words: string) => {
		el!.value = words;
		el!.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
	};
	/** Picks an action of the note with this headline. */
	const act = (headline: string, action: string) => {
		[...target.querySelectorAll<HTMLButtonElement>('[data-more]')]
			.find((b) => b.getAttribute('aria-label') === S.more(headline))
			?.click();
		flushSync();
		[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
			.find((b) => b.textContent?.trim() === action)
			?.click();
		flushSync();
	};
	/** Presses a button and waits for what it dispatched. */
	const press = async (name: string) => {
		const before = dispatch.mock.calls.length;
		button(name)?.click();
		await new Promise((r) => setTimeout(r));
		flushSync();
		return dispatch.mock.calls.slice(before).map(([intent]) => intent as AddOrSet);
	};
	return {
		target,
		headlines,
		button,
		radio,
		field,
		dispatch,
		showInText,
		fresh,
		changing,
		type,
		act,
		press,
		/** The plan has another text now. */
		text(to: string) {
			s = setup(to);
			flushSync();
		},
		select(id: string) {
			task = id;
			flushSync();
		},
		close() {
			void unmount(mounted.pop()!);
			flushSync();
		},
		open,
	};
}
interface AddOrSet {
	type: string;
	at?: { from: number; to: number };
	note: { date: string; headline: string; alert: string | null };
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
		v.type(v.fresh(), 'Still stuck\nWaiting.');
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
		v.act('Stuck', S.change);
		v.type(v.changing(), 'Moving again');
		expect(await v.press(S.save)).toHaveLength(1);
		expect(v.changing()?.value).toBe(stays ? 'Moving again' : undefined);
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
		// No button works there, so all of them show.
		expect(v.headlines()).toHaveLength(4);
	});

	it('a second press on Add writes nothing, and a level that was picked is enough', async () => {
		const v = show(plan(note('2026-02-01', 'Stuck')));
		expect(v.button(S.add)?.disabled).toBe(true);
		v.type(v.fresh(), 'Crane is broken');
		expect(await v.press(S.add)).toHaveLength(1);
		expect(v.fresh()?.value).toBe('');
		expect(await v.press(S.add)).toEqual([]);
		// The level it has already, picked again.
		v.radio('red')?.click();
		flushSync();
		expect(await v.press(S.add)).toMatchObject([{ note: { headline: S.level.red, alert: 'red' } }]);
	});

	it('dates a note after the last one also before the plan has been read again', async () => {
		const v = show(plan(''));
		const dates: string[] = [];
		for (const words of ['One', 'Two', 'Three']) {
			v.type(v.fresh(), words);
			dates.push(...(await v.press(S.add)).map((i) => i.note.date));
		}
		expect(dates).toEqual([...dates].sort());
		expect(new Set(dates).size).toBe(3);
	});

	describe('while a note is being changed', () => {
		const newer = note('2026-02-02', 'Newer');
		const start = () => {
			const v = show(plan(note('2026-02-01', 'Older') + newer));
			v.act('Newer', S.change);
			v.type(v.changing(), 'My words');
			return v;
		};
		const at = (text: string) => ({ from: text.indexOf('journalentry 2026-02-02 "Newer"') });

		it.each([
			['a note of its date arrives above it', note('2026-02-02', 'Theirs') + newer],
			['an older one arrives', note('2026-01-20', 'Theirs') + newer],
			['an older one is removed', newer],
			['the rest of the plan changes', `  note "x"\n${note('2026-02-01', 'Older')}${newer}`],
		])('%s: its words stay and go into the same note', async (_, body) => {
			const v = start();
			v.text(plan(body));
			expect(v.changing()?.value).toBe('My words');
			expect(await v.press(S.save)).toMatchObject([
				{ type: 'setStatusNote', at: at(plan(body)), note: { headline: 'My words' } },
			]);
			expect(v.changing()).toBeNull();
		});

		it.each([
			['is removed', ''],
			['says something else', note('2026-02-02', 'Theirs')],
		])('the note %s: its words become those of a new note', async (_, body) => {
			const v = start();
			v.text(plan(body));
			expect(v.changing()).toBeNull();
			expect(v.fresh()?.value).toBe('My words');
			expect(v.target.textContent).toContain(S.moved);
			expect(await v.press(S.add)).toMatchObject([
				{ type: 'addStatusNote', note: { headline: 'My words' } },
			]);
			expect(v.target.textContent).not.toContain(S.moved);
		});

		it('words that are there already stay, before those of the note that went', () => {
			const v = show(plan(newer));
			v.type(v.fresh(), 'First');
			v.act('Newer', S.change);
			v.type(v.changing(), 'Second');
			v.text(plan(''));
			expect(v.fresh()?.value).toBe('First\nSecond');
		});

		it('nothing typed: the form just closes', () => {
			const v = show(plan(newer));
			v.act('Newer', S.change);
			v.text(plan(''));
			expect(v.fresh()?.value).toBe('');
			expect(v.target.textContent).not.toContain(S.moved);
		});
	});

	it('keeps words that are not sent for their task, however the form went away', () => {
		const two = `${plan(note('2026-02-01', 'Stuck'))}task b "B" { duration 1d }\n`;
		const v = show(two);
		v.type(v.fresh(), 'Half a sentence');
		v.select('b');
		expect(v.fresh()?.value).toBe('');
		v.select('a');
		expect(v.fresh()?.value).toBe('Half a sentence');
		v.act('Stuck', S.change);
		v.type(v.changing(), 'Better words');
		v.close();
		v.open();
		expect(v.changing()?.value).toBe('Better words');
		// It came back by itself, so it does not take the focus.
		expect(document.activeElement).toBe(document.body);
	});

	it('waits for a schedule before a note can be dated', () => {
		const v = show(plan(''), { scheduled: false });
		expect(v.field()).toBeNull();
		expect(v.target.textContent).toContain(S.notScheduled);
	});
});
