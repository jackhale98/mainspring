// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices on one service that keeps files (ADR-0028; phase-5.md "Release 8", done when 2, 3, 4):
// random edits, saves, looks and undos on both, with writes cut off, answers lost, uploads that arrive
// late, offline spells, waits the service asks for, sign-ins that end, files changed between two calls,
// and a device closed in the middle and opened again from its store. Over random runs:
// - every edit ends in the text of both devices, or was in a conflict that was shown; an edit is only
//   gone when someone who had it in his text changed it;
// - no device conflicts with itself: a conflict is with text that the other device wrote;
// - no upload replaces a version its device had not read;
// - no text with errors reaches the service unasked;
// - a plan is `saved` only when its text is the base's, and in the end both are the service's text.
// Every value is used once, so a value says who typed it. Each kind of fault is counted, and the test
// fails when one never happened. FC_SEED picks the seed, SYNC_CLOUD_RUNS the runs (default 400),
// SYNC_CLOUD_COUNTS=1 prints the counts. Over 400 lines: the steps, the model and the oracle are one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FakeCloud, type CloudDevice, type WriteFault } from './cloud-testing';
import type { Device, Judge } from './sync-testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['SYNC_CLOUD_RUNS'] ?? 400);

const FIELDS = ['x', 't', 'm', 'n'] as const;
type Field = (typeof FIELDS)[number];
const fileOf = (f: Field) => (f === 'm' ? 'more.tji' : f === 'n' ? 'last.tji' : 'plan.tjp');
const task = (f: Field, n: number) => `task ${f} "${f}" {\n  effort ${n}d\n  allocate dev\n}\n`;
const PLAN = {
	'plan.tjp':
		'project demo "Demo" 2027-01-04 +3m\nresource dev "Dev"\n' +
		`${task('x', 1)}${task('t', 2)}include "more.tji"\ninclude "last.tji"\n`,
	'more.tji': task('m', 3),
	'last.tji': task('n', 4),
};
/** From here on a value does not schedule. */
const BAD = 100_000;
const judge: Judge = (f) => ({ ok: !/effort \d{6,}d/.test(Object.values(f).join('')) });

const valueIn = (text: string, f: Field): number => {
	const m = new RegExp(`task ${f} "[^"]*" \\{\\s*effort (\\d+)d`).exec(text);
	return m ? Number(m[1]) : -1;
};
const valueOf = (d: Device, f: Field) => valueIn(d.texts()[fileOf(f)]!, f);

type Who = 0 | 1;
type Op = 'save' | 'itself' | 'sync' | 'check';
type Step =
	| { readonly kind: 'edit'; readonly who: Who; readonly field: Field; readonly bad: boolean }
	| { readonly kind: 'undo'; readonly who: Who }
	| { readonly kind: 'run'; readonly who: Who; readonly op: Op }
	/** An edit and a save that goes wrong. */
	| {
			readonly kind: 'fault';
			readonly who: Who;
			readonly field: Field;
			readonly fault: WriteFault;
			readonly op: Op;
	  }
	| { readonly kind: 'arrive' }
	| { readonly kind: 'offline' | 'online' | 'signed-out' | 'busy'; readonly who: Who }
	/** `during`: what happens while the other runs, before its call number `call`. */
	| {
			readonly kind: 'during';
			readonly who: Who;
			readonly op: Op;
			readonly call: number;
			readonly what: 'edit' | 'other-saves' | 'editor' | 'drop' | 'close';
			readonly field: Field;
	  }
	| { readonly kind: 'reload'; readonly who: Who }
	| { readonly kind: 'resolve'; readonly who: Who; readonly take: 'ours' | 'theirs' };

const who = fc.constantFrom<Who>(0, 1);
const field = fc.constantFrom(...FIELDS);
const op = fc.constantFrom<Op>('save', 'itself', 'sync', 'check');
const k = <K extends string>(kind: K) => fc.constant(kind);
const fault = fc.record({
	kind: fc.constantFrom<WriteFault['kind']>('cut', 'lost', 'late'),
	at: fc.nat({ max: 2 }),
});
const bad = fc.integer({ min: 0, max: 7 }).map((n) => n === 0);
const step: fc.Arbitrary<Step> = fc.oneof(
	{ weight: 6, arbitrary: fc.record({ kind: k('edit'), who, field, bad }) },
	{ weight: 2, arbitrary: fc.record({ kind: k('undo'), who }) },
	{ weight: 6, arbitrary: fc.record({ kind: k('run'), who, op }) },
	{ weight: 5, arbitrary: fc.record({ kind: k('fault'), who, field, fault, op }) },
	{ weight: 3, arbitrary: fc.record({ kind: k('arrive') }) },
	{
		weight: 3,
		arbitrary: fc.record({
			kind: fc.constantFrom('offline' as const, 'signed-out' as const, 'busy' as const),
			who,
		}),
	},
	{ weight: 3, arbitrary: fc.record({ kind: k('online'), who }) },
	{
		weight: 4,
		arbitrary: fc.record({
			kind: k('during'),
			who,
			op,
			call: fc.nat({ max: 9 }),
			what: fc.constantFrom('edit', 'other-saves', 'editor', 'drop', 'close'),
			field,
		}) as fc.Arbitrary<Step>,
	},
	{ weight: 2, arbitrary: fc.record({ kind: k('reload'), who }) },
	{
		weight: 2,
		arbitrary: fc.record({
			kind: k('resolve'),
			who,
			take: fc.constantFrom('ours' as const, 'theirs' as const),
		}),
	},
);

const counts: Record<string, number> = {};
const count = (what: string, n = 1) => void (counts[what] = (counts[what] ?? 0) + n);

let open: CloudDevice[] = [];
const model = (steps: readonly Step[]) =>
	play(steps).finally(() => {
		for (const x of open.splice(0)) x.d.dispose();
	});

async function play(steps: readonly Step[]): Promise<void> {
	const cloud = new FakeCloud(PLAN);
	const time = { now: 1_000_000 };
	const dev = [
		await cloud.device('a', { judge, now: () => time.now }),
		await cloud.device('b', { judge, now: () => time.now }),
	];
	open = dev;
	const name = (w: Who) => dev[w]!.p.by;
	let next = 10;
	/** The values that must be found in the end, unless someone who saw them changed them. */
	const live = new Map<Field, Set<number>>(
		FIELDS.map((f) => [f, new Set([valueIn(PLAN[fileOf(f) as 'plan.tjp'], f)])]),
	);
	/** Values an undo brought back: the end may have another one, if nothing was changed after all. */
	const weak = new Set<string>();
	/** Values someone chose in a conflict: the end may have one, even if its writer went on. */
	const chose = new Set<string>();
	const author = new Map<number, string>();
	const notes: Array<[string, string]> = [];
	/**
	 * Values undone before the device knew that they arrived. When one did, and the other device saved
	 * over it first, its fingerprint is gone from the service: the undo is lost, the value stays. A known
	 * limit of fingerprints; it is counted.
	 */
	const undone = new Map<number, string>();
	const cameBack = (f: Field, v: number) =>
		undone.has(v) &&
		cloud.versions.some(
			(y) =>
				y.path === fileOf(f) &&
				y.by !== undone.get(v) &&
				valueIn(new TextDecoder().decode(y.bytes), f) === v,
		);
	const undos: Array<Array<[Field, number, number]>> = [[], []];
	/**
	 * The other known limit: a value arrived, its answer was lost, and the other device put the text from
	 * before it back. That is the writer's base, so for the writer nothing happened, and it goes again.
	 */
	const wentAgain = (f: Field, v: number) => {
		const seen = cloud.versions
			.filter((y) => y.path === fileOf(f))
			.map((y) => ({ by: y.by, v: valueIn(new TextDecoder().decode(y.bytes), f) }));
		const back = seen.findIndex(
			(y, i) => weak.has(`${f}${y.v}`) && y.by !== author.get(v) && seen[i - 1]?.v === v,
		);
		return back > 0 && seen.slice(back).some((y) => y.v === v && y.by === author.get(v));
	};

	const set = (d: Device, f: Field, to: number) => {
		const from = valueOf(d, f);
		const text = d.texts()[fileOf(f)]!;
		const at = text.indexOf(`task ${f} `);
		const line = text.slice(at, text.indexOf('\n', text.indexOf('effort', at)));
		d.type(fileOf(f), line, line.replace(/effort \d+d/, `effort ${to}d`));
		// As the wrapper does a moment after typing.
		d.c.core.recount();
		live.get(f)!.delete(from);
		live.get(f)!.add(to);
	};
	const edit = (w: Who, f: Field, isBad = false) => {
		const d = dev[w]!.d;
		const to = isBad ? BAD + next++ : next++;
		undos[w]!.push([f, valueOf(d, f), to]);
		author.set(to, name(w));
		set(d, f, to);
	};
	const check = () => {
		for (const [i, { d }] of dev.entries()) {
			const s = d.c.status;
			if (s.kind === 'saved') {
				for (const [p, t] of Object.entries(d.texts())) expect(d.c.core.base.files.get(p)).toBe(t);
			}
			const c = d.c.conflict;
			for (const x of c?.merge.conflicts ?? []) {
				// No conflict with oneself: the other side is a version that someone else wrote.
				const theirs = c!.theirs.files.get(x.file);
				const v = cloud.versions.filter(
					(y) => y.path === x.file && new TextDecoder().decode(y.bytes) === theirs,
				);
				expect(v.length, 'a version of the service').toBeGreaterThan(0);
				expect(
					v.some((y) => y.by !== name(i as Who)),
					`${name(i as Who)} conflicts with itself in ${x.file}`,
				).toBe(true);
				const n = /effort (\d+)d/.exec(x.theirs ?? '');
				if (n && author.get(Number(n[1])) === name(i as Who)) count('own text under a later save');
			}
		}
		for (const u of cloud.uploads) {
			expect(u.known, `${u.by} replaced ${u.path} unread`).toBe(true);
			expect(/effort \d{6,}d/.test(u.text), 'errors sent unasked').toBe(false);
		}
	};
	const run = async (w: Who, o: Op) => {
		const { c } = dev[w]!.d;
		const flow = c.core.cloud!;
		const out = await (o === 'save'
			? c.save()
			: o === 'sync'
				? c.sync()
				: o === 'check'
					? flow.check()
					: flow.saveItself());
		count(`answer ${out.kind}`);
		return out;
	};
	const resolve = async (w: Who, take: 'ours' | 'theirs') => {
		const { d } = dev[w]!;
		const c = d.c.conflict;
		if (!c) return;
		count('conflict resolved');
		const drop: Array<[Field, number, number]> = [];
		for (const x of c.merge.conflicts) {
			// The task is the one with their value in their file; ours is what is typed there now.
			const n = Number(/effort (\d+)d/.exec(x.theirs ?? '')?.[1]);
			const f = FIELDS.find((y) => valueIn(c.theirs.files.get(x.file) ?? '', y) === n);
			if (f) drop.push([f, n, valueOf(d, f)]);
		}
		const o = await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take })));
		if (o.kind !== 'conflict' && o.kind !== 'cancelled')
			for (const [f, theirs, ours] of drop) {
				const chosen = valueOf(d, f);
				live.get(f)!.delete(chosen === ours ? theirs : ours);
				chose.add(`${f}${chosen}`);
			}
	};
	const reload = async (w: Who) => {
		const { d } = dev[w]!;
		if (!d.c.core.disposed) await d.c.core.d.flush();
		dev[w]!.d = await d.reload();
		open = dev;
	};

	for (const s of steps) {
		// Time goes on a little, so that a wait ends now and then.
		time.now += 1_000;
		switch (s.kind) {
			case 'edit':
				edit(s.who, s.field, s.bad);
				break;
			case 'undo': {
				const u = undos[s.who]!.pop();
				// Only as the text still is: an undo after a merge is another edit.
				if (!u || valueOf(dev[s.who]!.d, u[0]) !== u[2]) break;
				count('undo');
				if (valueIn(dev[s.who]!.d.c.core.base.files.get(fileOf(u[0]))!, u[0]) !== u[2])
					undone.set(u[2], name(s.who));
				set(dev[s.who]!.d, u[0], u[1]);
				weak.add(`${u[0]}${u[1]}`);
				break;
			}
			case 'run':
				await run(s.who, s.op);
				break;
			case 'fault':
				edit(s.who, s.field);
				dev[s.who]!.p.fault = s.fault;
				await run(s.who, s.op);
				dev[s.who]!.p.fault = null;
				break;
			case 'arrive': {
				const n = cloud.late.length;
				const took = cloud.arrive();
				count('late upload taken', took);
				count('late upload refused', n - took);
				break;
			}
			case 'offline':
				dev[s.who]!.p.offline = true;
				break;
			case 'signed-out':
				dev[s.who]!.p.signedOut = true;
				break;
			case 'busy':
				dev[s.who]!.p.busy = 3_000;
				break;
			case 'online':
				dev[s.who]!.p.offline = false;
				dev[s.who]!.p.signedOut = false;
				break;
			case 'during': {
				const { p, d } = dev[s.who]!;
				const other = (1 - s.who) as Who;
				let n = s.call;
				let closed = false;
				p.before = async () => {
					if (n-- !== 0) return;
					count(`during: ${s.what}`);
					if (s.what === 'edit') edit(s.who, s.field);
					else if (s.what === 'other-saves') {
						edit(other, s.field);
						await run(other, 'save');
					} else if (s.what === 'editor') {
						// An editor without the app: a line of its own, which nobody else touches.
						const f = fileOf(s.field);
						notes.push([f, `# note ${next}\n`]);
						cloud.put(f, `${cloud.texts()[f]!}# note ${next++}\n`);
					} else if (s.what === 'drop') {
						p.offline = true;
					} else {
						// The plan keeper stores the text as the page goes.
						await d.c.core.d.flush();
						closed = true;
						d.dispose();
					}
				};
				await run(s.who, s.op);
				p.before = null;
				if (closed) await reload(s.who);
				break;
			}
			case 'reload':
				count('reload');
				await reload(s.who);
				break;
			case 'resolve':
				await resolve(s.who, s.take);
				break;
		}
		check();
	}

	// The end: both online, what was on its way arrives, conflicts are resolved, errors are fixed.
	count('late upload taken', cloud.arrive());
	for (const { p } of dev) {
		for (const [what, n] of Object.entries(p.happened)) count(what, n);
		p.offline = p.signedOut = false;
		p.busy = null;
	}
	const quiet = () =>
		dev.every(
			({ d }) => d.c.status.kind === 'saved' && d.c.core.base.revision === cloud.revision(),
		);
	for (let i = 0; i < 12 && !quiet(); i++) {
		time.now += 10_000;
		for (const w of [0, 1] as const) {
			await run(w, 'sync');
			if (dev[w]!.d.c.conflict) await resolve(w, i % 2 ? 'ours' : 'theirs');
			for (const f of FIELDS) if (valueOf(dev[w]!.d, f) >= BAD) edit(w, f);
			await run(w, 'itself');
			check();
		}
	}
	expect(dev.map(({ d }) => d.c.status.kind)).toEqual(['saved', 'saved']);
	const end = cloud.texts();
	for (const [f, line] of notes) expect(end[f], "the editor's line").toContain(line);
	for (const { d } of dev) {
		expect(d.texts()).toEqual(end);
		await d.c.core.d.flush();
		expect(Object.fromEntries((await d.store.open(d.c.core.d.id))!.files)).toEqual(end);
	}
	for (const f of FIELDS) {
		const v = valueIn(end[fileOf(f)]!, f);
		const want = [...live.get(f)!];
		if (cameBack(f, v)) count('undone text that the other built on');
		else if (!live.get(f)!.has(v) && !chose.has(`${f}${v}`) && wentAgain(f, v))
			count('text sent again over a restore');
		else if (!weak.has(`${f}${v}`) && !chose.has(`${f}${v}`))
			expect(want, `${f} ended with a value that was changed`).toContain(v);
		for (const x of want)
			if (x !== v && !weak.has(`${f}${x}`)) expect.fail(`${f}: ${x} is lost (it is ${v})`);
	}
}

const TAKES_LONG = 600_000;

describe('two devices and a service that keeps files (ADR-0028)', () => {
	it(
		'loses no edit, conflicts with nobody but the other, and replaces nothing unread',
		async () => {
			await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 22 }), model), {
				numRuns: RUNS,
				...SEED,
				endOnFailure: process.env['SYNC_CLOUD_RAW'] !== undefined,
			});
			if (process.env['SYNC_CLOUD_COUNTS']) console.log(JSON.stringify(counts, null, 1));
			if (RUNS < 100) return;
			for (const what of [
				'cut',
				'lost',
				'late',
				'late upload taken',
				'late upload refused',
				'offline',
				'auth',
				'rate-limited',
				'undo',
				'reload',
				'during: close',
				'during: edit',
				'during: other-saves',
				'during: editor',
				'during: drop',
				'conflict resolved',
				'answer blocked',
				'answer queued',
			])
				expect(counts[what] ?? 0, what).toBeGreaterThan(0);
		},
		TAKES_LONG,
	);
});
