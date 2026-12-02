// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Whether the device is online, as a rune (phase-4.md 9.1, 11.1; T11, T15): `navigator.onLine` and the
 * window's `online` and `offline` events. The plan chooser says on its GitHub rows that GitHub needs a
 * connection while this is false, and the GitHub sheet loads its lists again when it turns true.
 * `navigator.onLine` is only a hint (true on a network with no internet), so a request that fails is
 * still `offline` in words of its own (storage/net.ts); this only says what the browser knows. Lives
 * in the chooser's chunk, never in a first load.
 */
export class Online {
	/** The browser says it is online (true where it cannot say). */
	value = $state(true);
	#off: (() => void) | null = null;

	constructor(
		win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'navigator'> = window,
	) {
		this.value = win.navigator.onLine !== false;
		const on = (): void => void (this.value = true);
		const off = (): void => void (this.value = false);
		win.addEventListener('online', on);
		win.addEventListener('offline', off);
		this.#off = () => {
			win.removeEventListener('online', on);
			win.removeEventListener('offline', off);
		};
	}

	dispose(): void {
		this.#off?.();
		this.#off = null;
	}
}
