// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Project's baselines 0 to 10 as the plan's named ones (ADR-0026). The file does not say when each was set,
 * so they have the time it was saved. A task that a baseline does not have is not in it here either: it was
 * added later.
 */
import { FILE_HEAD, printBaseline, type BaselineTask } from '../../baselines/file';
import type { Outline } from './outline';
import type { Wall } from './types';
import { WORDS } from './words';

const LAST = 10;

export function baselinesText(
	tasks: Outline,
	entry: string,
	saved: Wall,
	epoch: (t: Wall) => number,
): string | null {
	const all = new Map<number, BaselineTask[]>();
	for (const { task, path, name } of tasks.items)
		for (const b of task?.baselines ?? []) {
			if (b.number < 0 || b.number > LAST || (b.start === null && b.finish === null)) continue;
			const list = all.get(b.number) ?? [];
			all.set(b.number, list);
			const [start, end] = [b.start, b.finish].map((t) => (t === null ? null : epoch(t)));
			// One task, one line, also when the file has the baseline twice.
			if (list[list.length - 1]?.id !== path)
				list.push({ id: path, name, start: start ?? null, end: end ?? null });
		}
	if (all.size === 0) return null;
	const lines = [...FILE_HEAD(entry)];
	for (const [n, list] of [...all].sort((a, b) => a[0] - b[0]))
		lines.push(
			...printBaseline({ id: `b${n}`, name: WORDS.baseline(n), at: epoch(saved), tasks: list }),
		);
	return `${lines.join('\n')}\n`;
}
