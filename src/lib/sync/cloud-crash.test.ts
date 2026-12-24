// SPDX-License-Identifier: GPL-2.0-or-later
// A page that dies between any two steps of the sync (ADR-0028, cloud-flow.ts): before or after a write to
// the browser's store, before or after the text is kept, or right after other people's text was applied.
// Two devices change tasks of their own, a and b, so whatever happens nobody is asked anything, nothing that
// was kept is lost, and in the end both have what the service has. cloud.property.test.ts closes the page at
// calls to the service only. CLOUD_CRASH_RUNS sizes it, FC_SEED is its first seed.
import { expect, it } from 'vitest';
import { FakeCloud, type CloudDevice, type WriteFault } from './cloud-testing';

const RUNS = Number(process.env['CLOUD_CRASH_RUNS'] ?? 60);
const FIRST = Number(process.env['FC_SEED'] ?? 1);

const task = (n: string, d = 1) => `task ${n} "${n}" {\n  effort ${d}d\n}\n`;
/** Each file has a task of each device, with a line between them that nobody changes. */
const file = (i: number) => `${task(`a${i}`)}# between ${i}\n${task(`b${i}`)}`;
const FILES = ['plan.tjp', 'x.tji', 'y.tji'];
const PLAN = {
	'plan.tjp': `project d "D" 2027-01-04 +3m\n${file(0)}include "x.tji"\ninclude "y.tji"\n`,
	'x.tji': file(1),
	'y.tji': file(2),
};
const effortOf = (files: Record<string, string>, n: string): number =>
	Number(
		new RegExp(`task ${n} "${n}" \\{\\s*effort (\\d+)d`).exec(Object.values(files).join(''))![1],
	);

/** mulberry32: numbers from 0 to 1 that a seed gives again. */
function numbers(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const died: Record<string, number> = {};

/** The page dies at the core's step number `at`; `kept`: the text typed last reached the store. */
function killAt(x: CloudDevice, at: number, before: boolean, kept: boolean): void {
	const { core } = x.d.c;
	let left = at;
	const die = async (what: string): Promise<never> => {
		died[what] = (died[what] ?? 0) + 1;
		if (kept) await core.d.flush();
		x.d.dispose();
		core.live();
		throw new Error('the page is gone');
	};
	const [keep, flushed, apply] = [
		core.keep.bind(core),
		core.flushed.bind(core),
		core.apply.bind(core),
	];
	core.keep = async (write) => {
		if (left-- !== 0) return keep(write);
		if (before) return die('before a write to the store');
		await write();
		return die('after a write to the store');
	};
	core.flushed = async () => {
		if (left-- !== 0) return flushed();
		if (before) return die('before the text is kept');
		await core.d.flush();
		return die('after the text is kept');
	};
	core.apply = (...args) => {
		const r = apply(...args);
		if (left-- === 0) {
			died['after their text is applied'] = (died['after their text is applied'] ?? 0) + 1;
			x.d.dispose();
		}
		return r;
	};
}

async function play(seed: number, keeps: number): Promise<void> {
	const next = numbers(seed);
	const upTo = (n: number) => Math.floor(next() * n);
	const cloud = new FakeCloud(PLAN);
	cloud.keeps = keeps;
	const time = { now: 1_000_000 };
	const devices: CloudDevice[] = [
		await cloud.device('a', { now: () => time.now }),
		await cloud.device('b', { now: () => time.now }),
	];
	/** What each task has to say in the end. */
	const wants = new Map<string, number>();
	const own = (x: CloudDevice) => FILES.map((_, i) => `${x.p.by}${i}`);
	const reload = async (w: number) => {
		const { p, d } = devices[w]!;
		const x = { p, d: await d.reload() };
		devices[w] = x;
		// What was typed since the text was last kept is gone with the page.
		for (const n of own(x)) if (wants.has(n)) wants.set(n, effortOf(x.d.texts(), n));
	};
	const fault = (): WriteFault => ({
		kind: (['cut', 'lost', 'late'] as const)[upTo(3)]!,
		at: upTo(3),
	});
	const sync = async ({ d }: CloudDevice) => {
		const how = next();
		const flow = d.c.core.cloud!;
		const o = await (how < 0.4
			? d.c.save()
			: how < 0.6
				? flow.saveItself()
				: how < 0.8
					? d.c.sync()
					: flow.check());
		expect(o.kind).not.toBe('conflict');
		if (o.kind === 'failed') expect(o.error.detail).not.toContain('unexpected');
	};
	let effort = 10;
	try {
		for (let step = 0; step < 35; step++) {
			time.now += 1000;
			const w = upTo(2);
			const x = devices[w]!;
			const { d, p } = x;
			const what = next();
			if (what < 0.4) {
				const i = upTo(3);
				const n = own(x)[i]!;
				d.type(FILES[i]!, task(n, effortOf(d.texts(), n)), task(n, effort));
				d.c.core.recount();
				wants.set(n, effort++);
				if (next() < 0.6) await d.c.core.d.flush();
			} else if (what < 0.47) {
				await d.c.core.d.flush();
				if (d.history.canUndo) expect(d.history.undo().status).toBe('done');
				d.c.core.recount();
				await d.c.core.d.flush();
				for (const n of own(x)) if (wants.has(n)) wants.set(n, effortOf(d.texts(), n));
			} else if (what < 0.67) {
				killAt(x, upTo(7), next() < 0.5, next() < 0.5);
				p.fault = next() < 0.4 ? fault() : null;
				await sync(x);
				p.fault = null;
				if (!d.c.core.disposed) {
					await d.c.core.d.flush();
					d.dispose();
				}
				await reload(w);
			} else if (what < 0.77) {
				p.fault = fault();
				await sync(x);
				p.fault = null;
			} else if (what < 0.82) cloud.arrive();
			else await sync(x);
		}
		cloud.arrive();
		for (let i = 0; i < 8; i++) {
			time.now += 1000;
			expect((await devices[i % 2]!.d.c.sync()).kind).not.toBe('conflict');
		}
		for (const { d } of devices) {
			expect(d.c.status.kind).toBe('saved');
			expect(d.texts()).toEqual(cloud.texts());
		}
		for (const [n, d] of wants) expect([n, effortOf(cloud.texts(), n)]).toEqual([n, d]);
	} finally {
		for (const { d } of devices) d.dispose();
	}
}

it.each([Infinity, 1, 0])(
	'a page that dies between two steps loses nothing: %s versions kept',
	async (keeps) => {
		for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
			await play(seed, keeps).catch((e: unknown) => {
				throw new Error(`FC_SEED=${seed}`, { cause: e });
			});
		}
		if (RUNS >= 60) expect(Object.keys(died)).toHaveLength(5);
	},
	120_000,
);
