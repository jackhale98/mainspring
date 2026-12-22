// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What asks the GitHub sheet to open (phase-4.md 7.3, 11.1, 29; T15): "Open from GitHub…" and "Save to
 * GitHub…" in the plan chooser and the Sync panel, and Reconnect, which the sync controller asks for
 * when the sign-in of a GitHub plan is gone (sync/controller.svelte.ts `reconnect`). `AppState.githubAsk`
 * holds it while the sheet is open; a type only, so that it costs no bytes.
 */
import type { GitHubLocation } from '../storage/types';
import type { SignInReturn } from './sign-in-return';

export interface GitHubAsk {
	readonly mode: 'open' | 'save' | 'reconnect';
	/** Reconnect: the plan's location, whose account has to sign in again. */
	readonly location?: GitHubLocation;
	/** Reconnect: signed out, or the account cannot reach the repository any more. */
	readonly why?: 'signed-out' | 'denied';
	/** GitHub has just sent the person back from its sign-in page (sign-in-return.ts): finish it first. */
	readonly returned?: SignInReturn;
	/** The sheet is done: `true` when the work was done (a plan opened or saved, the account signed in again). */
	readonly done?: (ok: boolean) => void;
}
