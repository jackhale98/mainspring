// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Keeps the keyboard's place in the details when a control takes itself away: a removed alternative, a
 * form that closes, "Replace with" once nobody is left to replace. The browser would put the focus on
 * the page. It goes to the next control where the removed one was, else to the last one there.
 *
 * Only for a control that had the focus when it went: a press elsewhere has moved it already.
 */
import type { Attachment } from 'svelte/attachments';

const CONTROLS =
	'button, select, input:not([type="hidden"]), textarea, a[href], summary, [tabindex="0"]';

const usable = (e: HTMLElement): boolean =>
	!e.matches(':disabled') && !e.hidden && e.getClientRects().length > 0;

export const keepFocus: Attachment<HTMLElement> = (root) => {
	/** From the focused control up to `root`: each element, and the one before it. */
	let path: { readonly at: Element; readonly before: Element | null }[] = [];

	const onin = (e: FocusEvent): void => {
		path = [];
		for (let at = e.target as Element | null; at && at !== root; at = at.parentElement)
			path.push({ at, before: at.previousElementSibling });
		path.push({ at: root, before: null });
	};
	const onout = (): void => {
		const was = path;
		// Some browsers say so when the control is removed too, and then it is gone in a moment.
		setTimeout(() => {
			if (path === was && was[0]?.at.isConnected) path = [];
		});
	};
	const seen = new MutationObserver(() => {
		if (!path[0] || path[0].at.isConnected) return;
		const i = path.findIndex((p) => p.at.isConnected);
		const home = path[i]?.at;
		const before = path[i - 1]?.before;
		path = [];
		if (!home || (document.activeElement && document.activeElement !== document.body)) return;
		const all = [...home.querySelectorAll<HTMLElement>(CONTROLS)].filter(usable);
		const next = before?.isConnected
			? all.find((e) => before.compareDocumentPosition(e) === Node.DOCUMENT_POSITION_FOLLOWING)
			: all[0];
		(next ?? all.at(-1))?.focus({ preventScroll: true });
	});

	root.addEventListener('focusin', onin);
	root.addEventListener('focusout', onout);
	seen.observe(root, { childList: true, subtree: true });
	return () => {
		seen.disconnect();
		root.removeEventListener('focusin', onin);
		root.removeEventListener('focusout', onout);
	};
};
