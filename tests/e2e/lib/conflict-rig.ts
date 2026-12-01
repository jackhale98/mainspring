// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the conflict view specs share (phase-4.md 8.3, 13.2; T16): one plan that both sides change in
 * seven places at once, so that a single merge has a conflict of every kind the view shows:
 *
 * | Place | Mine | Theirs | Conflict |
 * | --- | --- | --- | --- |
 * | the first line of plan.tjp | `# owner: Ana` | `# owner: Raj` | text (Keep both allowed) |
 * | Alpha's effort | 5d | 8d | attribute |
 * | Beta's name | "Beta Mine" | "Beta Theirs" | block, both edited |
 * | Gamma | effort 2d | deleted | block, deleted by theirs |
 * | Delta | deleted | effort 3d | block, deleted by mine |
 * | work/more.tji | effort 3d | deleted | file, deleted by theirs |
 * | notes.tji | added | added, other text | file, added twice |
 *
 * Their side is a commit on the fake GitHub (`pushTheirs`), mine are edits typed in the open page
 * (`typeMine`, through the hook as the editor's typing). The expected committed text of any choice
 * is composed from the named pieces below, never from the app.
 */
import type { Page } from '@playwright/test';
import type { FakeGitHub } from '../../fakes/github/fake-github';
import { expect } from './fixtures';
import { DIR, REPO, call, TOKEN_A } from './sync-rig';

export { TOKEN_A };

export const TEAM = 'resource dev "Dev"\n';
const HEAD =
	'project demo "Demo" 2027-01-04 +3m\ninclude "people/team.tji"\ninclude "work/more.tji"\n';
export const task = (id: string, name: string, effort: string): string =>
	`task ${id} "${name}" {\n  effort ${effort}\n  allocate dev\n}\n`;
const EPSILON = task('e', 'Epsilon', '1d');
const ZETA = task('z', 'Zeta', '1d');
export const MORE = (effort: string): string => task('more', 'More', effort);
export const MINE_TASK = task('mine', 'Mine', '1d');
export const THEIRS_TASK = task('theirs', 'Theirs', '2d');

/**
 * The parts of plan.tjp that the two sides change. `extra` is what each side appends at the end of the
 * file: with edits elsewhere in the top level the merge takes both appended tasks in, ours first, so
 * the "added twice" conflict (Keep both) has a plan of its own (`APPENDED`).
 */
export interface PlanParts {
	readonly top: string;
	readonly alpha: string;
	readonly beta: string;
	readonly gamma: string;
	readonly delta: string;
	readonly extra: string;
}

export const BASE_PARTS: PlanParts = {
	top: '',
	alpha: task('a', 'Alpha', '3d'),
	beta: task('b', 'Beta', '2d'),
	gamma: task('c', 'Gamma', '1d'),
	delta: task('d', 'Delta', '1d'),
	extra: '',
};
export const MINE_PARTS: PlanParts = {
	top: '# owner: Ana\n',
	alpha: task('a', 'Alpha', '5d'),
	beta: task('b', 'Beta Mine', '2d'),
	gamma: task('c', 'Gamma', '2d'),
	delta: '',
	extra: '',
};
export const THEIRS_PARTS: PlanParts = {
	top: '# owner: Raj\n',
	alpha: task('a', 'Alpha', '8d'),
	beta: task('b', 'Beta Theirs', '2d'),
	gamma: '',
	delta: task('d', 'Delta', '3d'),
	extra: '',
};

/** plan.tjp from its parts (the order is the base's: Alpha, Beta, Gamma, Epsilon, Delta, Zeta). */
export const planOf = (p: PlanParts): string =>
	`${p.top}${HEAD}${p.alpha}${p.beta}${p.gamma}${EPSILON}${p.delta}${ZETA}${p.extra}`;

export type Files = Record<string, string>;

export const BASE: Files = {
	'plan.tjp': planOf(BASE_PARTS),
	'people/team.tji': TEAM,
	'work/more.tji': MORE('2d'),
};

/** Their commit: files changed, `null` deleted. */
export const THEIRS: Record<string, string | null> = {
	'plan.tjp': planOf(THEIRS_PARTS),
	'work/more.tji': null,
	'notes.tji': 'their notes\n',
};

/** The notes file both sides add. */
export const NOTES = { mine: 'my notes\n', theirs: 'their notes\n' } as const;

/** What the person types, as the hook's `replaceText` does (the first `find` in `file`). */
export const MINE_EDITS: ReadonlyArray<readonly [file: string, find: string, insert: string]> = [
	['plan.tjp', 'project demo', `${MINE_PARTS.top}project demo`],
	['plan.tjp', BASE_PARTS.alpha, MINE_PARTS.alpha],
	['plan.tjp', BASE_PARTS.beta, MINE_PARTS.beta],
	['plan.tjp', BASE_PARTS.gamma, MINE_PARTS.gamma],
	['plan.tjp', BASE_PARTS.delta, MINE_PARTS.delta],
	['work/more.tji', 'effort 2d', 'effort 3d'],
];

/** The files as my side has them after `MINE_EDITS` and the added notes file. */
export const MINE: Files = {
	'plan.tjp': planOf(MINE_PARTS),
	'people/team.tji': TEAM,
	'work/more.tji': MORE('3d'),
	'notes.tji': NOTES.mine,
};

/** The base files as the fake holds them: under the plan's folder. */
export function seedConflict(github: FakeGitHub, tokens: readonly string[] = [TOKEN_A]): void {
	for (const t of tokens) github.addToken(t, { login: 'octo' });
	github.seedRepo({
		owner: 'octo',
		name: 'plans',
		files: Object.fromEntries(Object.entries(BASE).map(([p, t]) => [`${DIR}/${p}`, t])),
	});
}

/** Their commit on the fake. */
export function pushTheirs(
	github: FakeGitHub,
	files: Record<string, string | null> = THEIRS,
): string {
	return github.commit(REPO, {
		files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`${DIR}/${p}`, t])),
		author: 'octocat',
		message: 'Change from the other side',
	});
}

/** Types every one of my edits into the open page and adds my notes file; checks the text is mine. */
export async function typeMine(page: Page): Promise<void> {
	for (const [file, find, insert] of MINE_EDITS) {
		expect(await call(page, 'replaceText', file, find, insert), `${file}: ${find}`).toBe(true);
	}
	expect(await call(page, 'addFile', 'notes.tji', NOTES.mine)).toBe('added');
	expect(await call(page, 'texts')).toEqual(MINE);
}

/** The pieces of the expected text of each choice (module comment). */
export type Which = 'ours' | 'theirs' | 'both' | { text: string };
export type Picks = {
	readonly top: Which;
	readonly alpha: Which;
	readonly beta: Which;
	readonly gamma: Which;
	readonly delta: Which;
	readonly more: Which;
	readonly notes: Which;
};

/** What a choice puts where the region was: the side's text, or both, or the typed text. */
function piece(w: Which, ours: string, theirs: string): string {
	return typeof w === 'object'
		? w.text
		: w === 'ours'
			? ours
			: w === 'theirs'
				? theirs
				: ours + theirs;
}

/** The files the app must hold, and commit, after `picks` (module comment). */
export function expected(p: Picks): Files {
	// Alpha's conflict is the statement `effort …` inside its block, not the block.
	const stmt = piece(p.alpha, 'effort 5d', 'effort 8d');
	const alpha = `task a "Alpha" {\n  ${stmt}\n  allocate dev\n}\n`;
	const plan: PlanParts = {
		top: piece(p.top, MINE_PARTS.top, THEIRS_PARTS.top),
		alpha,
		beta: piece(p.beta, MINE_PARTS.beta, THEIRS_PARTS.beta),
		gamma: piece(p.gamma, MINE_PARTS.gamma, THEIRS_PARTS.gamma),
		delta: piece(p.delta, MINE_PARTS.delta, THEIRS_PARTS.delta),
		extra: '',
	};
	return {
		'plan.tjp': planOf(plan),
		'people/team.tji': TEAM,
		// No choice removes a file: Take theirs on a file they deleted keeps its base text here.
		'work/more.tji':
			typeof p.more === 'object' ? p.more.text : p.more === 'ours' ? MORE('3d') : MORE('2d'),
		'notes.tji': piece(p.notes, NOTES.mine, NOTES.theirs),
	};
}

/** The files the fake holds after the merge is committed: a file they deleted stays deleted, unchanged. */
export function committed(p: Picks): Files {
	const files = expected(p);
	// Their deletion stands when the text is still the base's (never written back, 8.1 #5).
	if (files['work/more.tji'] === BASE['work/more.tji']) delete files['work/more.tji'];
	return files;
}

/**
 * Two tasks appended at the end of plan.tjp, one by each side and nothing else changed: one block
 * conflict "added twice" with Keep both (6.4 rule 3).
 */
export const APPENDED = {
	ours: planOf(BASE_PARTS) + MINE_TASK,
	theirs: planOf(BASE_PARTS) + THEIRS_TASK,
	/** What each choice leaves in plan.tjp. */
	of: (w: Which): string => planOf(BASE_PARTS) + piece(w, MINE_TASK, THEIRS_TASK),
} as const;

/** Types my appended task (`APPENDED`) after Zeta, as the editor's typing would. */
export async function typeAppended(page: Page): Promise<void> {
	expect(await call(page, 'replaceText', 'plan.tjp', ZETA, `${ZETA}${MINE_TASK}`)).toBe(true);
	expect((await call(page, 'texts'))['plan.tjp']).toBe(APPENDED.ours);
}
