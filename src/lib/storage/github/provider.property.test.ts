// SPDX-License-Identifier: GPL-2.0-or-later
// A property of the GitHub provider on the fake GitHub (provider.ts; phase-4.md 7.3, 8.1 #5, 13.1):
// for random plans (nested paths, any bytes) and a random write over them (some files changed, some
// given with the bytes they already have, some added), the commit's tree differs from the base's in
// exactly the paths whose bytes changed, only those are uploaded, nothing is removed, and a read
// gives every file back byte for byte. Folder names never end in .tji or .tjp, so no path is
// both a file and a folder. Runs take FC_SEED.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { githubRig } from '../testing/github-rig';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };

const segment = fc.constantFrom('a', 'b', 'parts', 'deep', 'x y', 'é');
const planPath = fc
	.tuple(
		fc.array(segment, { maxLength: 2 }),
		fc.constantFrom('p', 'q', 'r', 's'),
		fc.constantFrom('.tji', '.tjp'),
	)
	.map(([dirs, name, ext]) => [...dirs, `${name}${ext}`].join('/'));
const content = fc.uint8Array({ maxLength: 300 });
const plan = fc.dictionary(planPath, content, { minKeys: 1, maxKeys: 8 });

describe('a write changes exactly what changed (property)', () => {
	it('tree diff = changed paths; read back = base with the write', async () => {
		await fc.assert(
			fc.asyncProperty(plan, plan, fc.boolean(), async (initial, edits, resend) => {
				const r = githubRig();
				const seed: Record<string, Uint8Array> = { 'README.md': new Uint8Array([1]) };
				for (const [p, b] of Object.entries(initial)) seed[`plan/${p}`] = b;
				r.gh.seedRepo({ owner: 'octo', name: 'plans', files: seed });
				const loc = r.loc(await r.signIn(), { dir: 'plan' });
				const base = r.gh.head('octo/plans') ?? '';
				const write = new Map(Object.entries(edits));
				if (resend)
					for (const [p, b] of Object.entries(initial)) if (!write.has(p)) write.set(p, b);
				r.gh.clearRequests();
				const out = await r.client.provider.write(loc, { base, files: write, message: 'm' });
				const same = (p: string) => {
					const a = initial[p];
					const b = write.get(p);
					return a !== undefined && b !== undefined && Buffer.from(a).equals(Buffer.from(b));
				};
				const changed = [...write.keys()].filter((p) => !same(p)).sort();
				if (changed.length === 0) {
					expect(out).toEqual({ status: 'written', revision: base });
					return;
				}
				if (out.status !== 'written') throw new Error(JSON.stringify(out));
				const repo = r.gh.repo('octo/plans');
				const t = (sha: string) => repo.flatten(repo.commit(sha)?.tree ?? '');
				const before = t(base);
				const after = t(out.revision);
				const differs = [...new Set([...before.keys(), ...after.keys()])]
					.filter((p) => JSON.stringify(before.get(p)) !== JSON.stringify(after.get(p)))
					.sort();
				expect(differs).toEqual(changed.map((p) => `plan/${p}`).sort());
				expect([...before.keys()].every((p) => after.has(p))).toBe(true);
				expect(r.gh.requestsOf('createBlob')).toHaveLength(changed.length);
				const back = await r.client.provider.read(loc);
				const expected = new Map(Object.entries(initial));
				for (const [p, b] of write) expected.set(p, b);
				expect([...back.files.keys()].sort()).toEqual([...expected.keys()].sort());
				for (const [p, b] of expected) expect([...back.files.get(p)!], p).toEqual([...b]);
			}),
			{ numRuns: 40, ...SEED },
		);
	}, 60_000);
});
