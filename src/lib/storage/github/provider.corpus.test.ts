// SPDX-License-Identifier: GPL-2.0-or-later
// 13.1's corpus round trip for the GitHub provider: every golden plan and every storage fixture is
// pushed through the provider into a folder of a repository on the fake GitHub (as "Save to
// GitHub…" does: one commit of every file), read back byte for byte (the files with bytes that
// are not UTF-8 too, as bytes), and its blobs are git's ids of those bytes. Then one file is edited
// and committed the way the sync controller commits (only the files whose text changed): the
// commit's tree differs from the base's in that one path, every other file keeps its blob, and the
// edited one is exactly the edited text.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { blobSha } from '../../../../tests/fakes/github';
import { goldenPlans, INVALID_UTF8_FILE, ROOT, walk } from '../../../../tests/roundtrip/corpus';
import { decodeSnapshot, encodeFiles, encodePlanFile } from '../codec';
import { githubRig } from '../testing/github-rig';
import { isPlanFile } from '../types';

interface Case {
	readonly id: string;
	readonly root: string;
	readonly entry: string;
	readonly files: readonly string[];
}

/** The storage fixtures, each folder one plan; `walk` gives paths relative to it. */
function storagePlans(): Case[] {
	const base = path.join(ROOT, 'tests/fixtures/storage');
	return fs
		.readdirSync(base, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => {
			const files = walk(path.join(base, d.name));
			const entry = files.filter((f) => f.endsWith('.tjp')).sort()[0] ?? '';
			return { id: `storage/${d.name}`, root: `tests/fixtures/storage/${d.name}`, entry, files };
		});
}

const cases: Case[] = [...goldenPlans(), ...storagePlans()];

describe('the corpus through the GitHub provider (13.1)', () => {
	it.each(cases.map((c) => [c.id, c] as const))(
		'%s: pushed and read back byte for byte; an edit of one file commits only that file',
		async (_id, c) => {
			const r = githubRig();
			r.gh.seedRepo({ owner: 'octo', name: 'plans', files: { 'README.md': 'plans\n' } });
			const loc = r.loc(await r.signIn(), { dir: `corpus/${c.id.replace(/[^\w-]/g, '_')}` });
			const raw = new Map<string, Uint8Array>();
			for (const f of c.files)
				raw.set(f, new Uint8Array(fs.readFileSync(path.join(ROOT, c.root, f))));
			const plan = new Map([...raw].filter(([f]) => isPlanFile(f)));

			const first = await r.client.provider.write(loc, {
				base: r.gh.head('octo/plans') ?? '',
				files: plan,
				message: `Add ${c.id}`,
			});
			if (first.status !== 'written') throw new Error(JSON.stringify(first));
			const snap = await r.client.provider.read(loc);
			expect(snap.revision).toBe(first.revision);
			expect([...snap.files.keys()].sort()).toEqual([...plan.keys()].sort());
			for (const [f, b] of plan) {
				expect([...snap.files.get(f)!], f).toEqual([...b]);
				expect(r.gh.files('octo/plans', { dir: loc.dir })[f]?.equals(Buffer.from(b)), f).toBe(true);
			}
			const repo = r.gh.repo('octo/plans');
			const treeOf = (sha: string) => repo.flatten(repo.commit(sha)?.tree ?? '');
			for (const [f, b] of plan)
				expect(treeOf(first.revision).get(`${loc.dir}/${f}`)?.sha).toBe(blobSha(b));
			const base = decodeSnapshot(snap);
			for (const f of base.lossy) {
				expect([INVALID_UTF8_FILE, 'tests/fixtures/storage/invalid-utf8/notes.tji']).toContain(
					`${c.root}/${f}`,
				);
			}

			// Open, edit the entry, commit what changed.
			const ws = new Map(base.files);
			const edited = `${ws.get(c.entry) ?? ''}# edited\n`;
			ws.set(c.entry, edited);
			const changed = new Map([...ws].filter(([f, t]) => base.files.get(f) !== t));
			expect([...changed.keys()]).toEqual([c.entry]);
			r.gh.clearRequests();
			const second = await r.client.provider.write(loc, {
				base: snap.revision,
				files: encodeFiles(changed),
				message: 'Edit',
			});
			if (second.status !== 'written') throw new Error(JSON.stringify(second));
			expect(r.gh.requestsOf('createBlob')).toHaveLength(1);
			const before = treeOf(first.revision);
			const after = treeOf(second.revision);
			const differs = [...new Set([...before.keys(), ...after.keys()])].filter(
				(p) =>
					before.get(p)?.sha !== after.get(p)?.sha || before.get(p)?.mode !== after.get(p)?.mode,
			);
			expect(differs).toEqual([`${loc.dir}/${c.entry}`]);
			const back = await r.client.provider.read(loc);
			expect([...back.files.get(c.entry)!]).toEqual([...encodePlanFile(edited)]);
			for (const [f, b] of plan)
				if (f !== c.entry) expect([...back.files.get(f)!], f).toEqual([...b]);
		},
	);

	it('covers every golden plan and every storage fixture', () => {
		expect(cases.length).toBeGreaterThanOrEqual(goldenPlans().length + 4);
	});
});
