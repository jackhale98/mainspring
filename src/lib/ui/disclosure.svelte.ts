// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * A <details> whose owner knows whether it is open. The browser opens it at the tap and says so with
 * `toggle` a task later. `open={…}` in a component is written again whenever anything of the element
 * is drawn again, so a schedule or another row that lands in between would shut what a finger has just
 * opened. This writes `open` only when the owner changes its mind.
 *
 *   <details {@attach disclosure(() => open, (on) => onopen(on))}>
 */
import type { Attachment } from 'svelte/attachments';

export function disclosure(
	open: () => boolean,
	onopen: (open: boolean) => void,
): Attachment<HTMLDetailsElement> {
	return (el) => {
		const wanted = $derived(open());
		$effect(() => {
			el.open = wanted;
		});
		const told = (): void => onopen(el.open);
		el.addEventListener('toggle', told);
		return () => el.removeEventListener('toggle', told);
	};
}
