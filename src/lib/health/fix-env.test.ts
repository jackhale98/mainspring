// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '../state/app.svelte';
import { fixEnv } from './fix-env';

describe('fixEnv', () => {
	it('sends each door to the app, and leaves as its place says', async () => {
		const app = {
			openDependencyPicker: vi.fn(),
			showWhy: vi.fn(),
			showRange: vi.fn(),
			shell: null as { showInText: ReturnType<typeof vi.fn> } | null,
			selection: { selectResource: vi.fn() },
			edits: { say: vi.fn() },
		};
		const leave = vi.fn(() => Promise.resolve());
		const env = fixEnv(app as unknown as AppState, leave);
		env.openDependencyPicker('a', 'predecessor');
		expect(app.openDependencyPicker).toHaveBeenCalledWith('a', 'predecessor');
		env.showWhy('a');
		expect(app.showWhy).toHaveBeenCalledWith('a');
		env.openInCalendar('dev');
		expect(app.selection.selectResource).toHaveBeenCalledWith('dev', 'visual');
		const at = { file: 'plan.tjp', from: 0, to: 1 };
		env.showInText(at as never);
		expect(app.showRange).toHaveBeenCalledWith(at);
		app.shell = { showInText: vi.fn() };
		env.showInText(at as never);
		expect(app.shell.showInText).toHaveBeenCalledWith(at);
		env.say('No');
		expect(app.edits.say).toHaveBeenCalledWith('No', true);
		await env.leave('text');
		expect(leave).toHaveBeenCalledWith('text');
	});
});
