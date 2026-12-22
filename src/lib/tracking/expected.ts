// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * When a task's recorded progress is worth comparing with the expected one (phase-5.md 5.3): 5 points
 * apart or more, the step of the progress handle. TaskJuggler's own gauge compares exactly, so nearly
 * every running task would be marked, and a group's gauge is its worst child's: the numbers decide here.
 */
export const APART = 5;

/** The expected percent to show beside the recorded one; null when they agree or either is missing. */
export function expectedBeside(recorded: number | null, expected: number | null): number | null {
	if (recorded === null || expected === null) return null;
	// Above 100 where more work is recorded than the task's effort (protocol.ts `expectedComplete`).
	const e = Math.min(100, Math.round(expected));
	return Math.abs(recorded - e) >= APART ? e : null;
}
