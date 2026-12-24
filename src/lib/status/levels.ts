// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The alert levels as the views name and draw them (ADR-0029 #2). A plan without `alertlevels` of its
 * own says On track, At risk and Need help in the theme's colours; one with its own keeps its names and
 * colours. The shape differs from level to level as well as the colour (WCAG 1.4.1).
 */
import type { JournalResult } from '../../engine/protocol';
import { statusStrings as S } from '../strings-status';

/** `ok` is the lowest level and `alert` the highest; the others stand between them. */
export type LevelShape = 'ok' | 'flag' | 'square' | 'hexagon' | 'alert';

export interface Level {
	readonly id: string;
	readonly name: string;
	/** The plan's own colour; null takes the theme's for the shape. */
	readonly color: string | null;
	readonly shape: LevelShape;
}

/** TaskJuggler's default levels (AlertLevelDefinitions.rb). */
const DEFAULTS = [
	['green', 'Green', '#008000'],
	['yellow', 'Yellow', '#BEA800'],
	['red', 'Red', '#C00000'],
] as const;
const BETWEEN = ['flag', 'square', 'hexagon'] as const;

const shapeOf = (i: number, count: number): LevelShape =>
	i === 0 ? 'ok' : i === count - 1 ? 'alert' : (BETWEEN[(i - 1) % BETWEEN.length] ?? 'flag');

/** A plan's colour can be any text that holds `#` and hex digits: only a plain colour goes into a style. */
const colorOf = (written: string | undefined): string | null =>
	written !== undefined && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(written) ? written : null;

const standard = (): Level[] =>
	DEFAULTS.map(([id], i) => ({
		id,
		name: S.level[id],
		color: null,
		shape: shapeOf(i, DEFAULTS.length),
	}));

/** The levels of a result's journal, lowest first. */
export function journalLevels(journal: JournalResult): readonly Level[] {
	const { levels } = journal;
	const isStandard =
		levels.length === DEFAULTS.length &&
		DEFAULTS.every(
			([id, name, color], i) =>
				levels[i]?.id === id && levels[i]?.name === name && levels[i]?.color === color,
		);
	if (isStandard) return standard();
	return levels.map((l, i) => ({
		id: l.id,
		name: l.name,
		color: colorOf(l.color),
		shape: shapeOf(i, levels.length),
	}));
}

/**
 * The levels a new note can have. `ids` and `names` are the text's (`alertLevels`, `alertNames`), so that
 * the form offers what the plan has now; the result's journal gives the colours of the plan's own. Null
 * when neither tells: a macro writes the levels and no result has them yet.
 */
export function formLevels(
	journal: JournalResult | undefined,
	ids: readonly string[] | null,
	names: ReadonlyMap<string, string> | null,
): readonly Level[] | null {
	if (ids === null) return journal ? journalLevels(journal) : null;
	const isStandard =
		ids.length === DEFAULTS.length &&
		DEFAULTS.every(([id, name], i) => ids[i] === id && (names === null || names.get(id) === name));
	if (isStandard) return standard();
	return ids.map((id, i) => ({
		id,
		name: names?.get(id) ?? id,
		color: colorOf(journal?.levels.find((l) => l.id === id)?.color),
		shape: shapeOf(i, ids.length),
	}));
}
