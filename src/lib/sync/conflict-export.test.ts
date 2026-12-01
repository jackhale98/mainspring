// SPDX-License-Identifier: GPL-2.0-or-later
// "Download both versions" (conflict-export.ts; phase-4.md 8.3): yours and theirs in one zip, every
// file of each side at its path, bytes as the codec writes them, delivered as Export delivers.
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ImageEnv } from '../export/deliver';
import { bothVersionsFile, downloadBothVersions, type BothVersions } from './conflict-export';

const dec = new TextDecoder();
const BOTH: BothVersions = {
	name: 'Demo plan',
	ours: new Map([
		['plan.tjp', 'effort 5d\r\n'],
		['people/team.tji', 'resource dev "Dev"\n'],
	]),
	theirs: new Map([
		['plan.tjp', 'effort 8d\r\n'],
		['work/new.tji', '# only there\n'],
	]),
};

function env(): ImageEnv & { downloads: string[] } {
	const downloads: string[] = [];
	return { downloads, share: null, download: (_b, name) => void downloads.push(name) };
}

describe('download both versions', () => {
	it('holds every file of each side under its own folder, byte for byte', async () => {
		const f = bothVersionsFile(BOTH, new Date(2026, 2, 2));
		expect(f.name).toBe('Demo-plan-both-versions.zip');
		expect(f.type).toBe('application/zip');
		const z = unzipSync(new Uint8Array(await f.arrayBuffer()));
		expect(Object.keys(z).sort()).toEqual([
			'theirs/plan.tjp',
			'theirs/work/new.tji',
			'yours/people/team.tji',
			'yours/plan.tjp',
		]);
		expect(dec.decode(z['yours/plan.tjp'])).toBe('effort 5d\r\n');
		expect(dec.decode(z['theirs/plan.tjp'])).toBe('effort 8d\r\n');
		expect(dec.decode(z['theirs/work/new.tji'])).toBe('# only there\n');
	});

	it('downloads on a desktop and says what it made', async () => {
		const e = env();
		const r = await downloadBothVersions(BOTH, { phone: false, env: e });
		expect(r).toEqual({ delivery: 'downloaded', name: 'Demo-plan-both-versions.zip' });
		expect(e.downloads).toEqual(['Demo-plan-both-versions.zip']);
	});

	it('goes to the share sheet on a phone that can take the file', async () => {
		const shared: string[] = [];
		const e: ImageEnv = {
			share: { can: () => true, send: async (f) => void shared.push(f.name) },
			download: () => undefined,
		};
		const r = await downloadBothVersions(BOTH, { phone: true, env: e });
		expect(r.delivery).toBe('shared');
		expect(shared).toEqual(['Demo-plan-both-versions.zip']);
	});
});
