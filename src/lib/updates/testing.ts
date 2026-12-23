// SPDX-License-Identifier: GPL-2.0-or-later
/** For the tests of the update links: every golden plan TaskJuggler schedules. */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../../../tests/grammar/corpus';

export function goldenIds(): readonly string[] {
	const dir = path.join(ROOT, 'engine/golden/expected');
	return fs
		.readdirSync(dir)
		.filter((f) => f.endsWith('.json'))
		.map((f) => f.slice(0, -5));
}
