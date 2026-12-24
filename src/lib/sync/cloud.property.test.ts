// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices on one service that keeps files (ADR-0028; phase-5.md "Release 8", done when 2, 3, 4):
// random edits, saves, looks and undos on both, one after the other and at the same time, with writes cut
// off, answers lost, uploads that arrive late or after the page closed, offline spells, a dead network
// that the browser does not see, waits the service asks for, sign-ins that end, long pauses, files
// changed between two calls, a main file that goes missing or empty, bytes that are no text, the switch
// turned off and on, and a device closed in the middle and opened again from its store. Always:
// - every edit ends in the text of both devices, or was in a conflict that was shown; an edit is only
//   gone when someone who had it in his text changed it; what was undone does not come back;
// - no device conflicts with itself: the other side of a conflict is a value that someone else put there;
// - no upload replaces a version its device had not read, or one with bytes that are no text unasked;
// - no text with errors reaches the service unasked, and with the switch off nothing goes by itself;
// - an empty or missing main file is never taken in, and nothing but the person's Save writes meanwhile;
// - a plan is `saved` only when its text is the base's, and in the end both are the service's text.
// Every value is used once, so a value says who typed it. Each kind of fault is counted, and the test
// fails when one never happened. FC_SEED picks the seed, SYNC_CLOUD_RUNS the runs (default 1,000),
// SYNC_CLOUD_COUNTS=1 prints the counts. Over 400 lines: the steps, the model and the oracle are one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LATE_MS, MAIN_AGAIN_MS } from './cloud-flow';
import { decodePlanFile } from '../storage/codec';
import { FakeCloud, type CloudDevice, type WriteFault } from './cloud-testing';
import type { Device, Judge } from './sync-testing';

const SEED = process.env['FC_SEED'] === undefined ? {} : { seed: Number(process.env['FC_SEED']) };
const RUNS = Number(process.env['SYNC_CLOUD_RUNS'] ?? 1_000);

const FIELDS = ['x', 't', 'm', 'n'] as const;
type Field = (typeof FIELDS)[number];
const MAIN = 'plan.tjp';
const fileOf = (f: Field) => (f === 'm' ? 'more.tji' : f === 'n' ? 'last.tji' : MAIN);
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
const read = (b: Uint8Array) => new TextDecoder().decode(b);
const lossy = (b: Uint8Array) => decodePlanFile(b).lossy;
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
	| { readonly kind: 'offline' | 'dead' | 'online' | 'signed-out' | 'busy'; readonly who: Who }
	/** A long pause: what is on its way arrives before its end, or never. */
	| { readonly kind: 'pause'; readonly arrives: boolean }
	/** Another editor takes the main file away or empties it, or puts it back as it was. */
	| { readonly kind: 'main'; readonly how: 'missing' | 'empty' | 'back' }
	/** Another editor adds a line that is not UTF-8. */
	| { readonly kind: 'bytes'; readonly field: Field }
	/** Save, and "Save anyway" to the question about such bytes. */
	| { readonly kind: 'answer'; readonly who: Who }
	| { readonly kind: 'switch'; readonly who: Who; readonly on: boolean }
	/** Both at once, on a service that takes its time: `turns` for each call, and one types meanwhile. */
	| {
			readonly kind: 'together';
			readonly ops: readonly [Op, Op];
			readonly turns: readonly number[];
			readonly field: Field;
			readonly who: Who;
	  }
	/** `during`: what happens while the other runs, before its call number `call`. */
	| {
			readonly kind: 'during';
			readonly who: Who;
			readonly op: Op;
			readonly call: number;
			readonly what: 'edit' | 'other-saves' | 'editor' | 'drop' | 'close' | 'close-lands';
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
			kind: fc.constantFrom<'offline' | 'dead' | 'signed-out' | 'busy'>(
				'offline',
				'dead',
				'signed-out',
				'busy',
			),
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
			what: fc.constantFrom('edit', 'other-saves', 'editor', 'drop', 'close', 'close-lands'),
			field,
		}) as fc.Arbitrary<Step>,
	},
	{ weight: 2, arbitrary: fc.record({ kind: k('reload'), who }) },
	{ weight: 2, arbitrary: fc.record({ kind: k('pause'), arrives: fc.boolean() }) },
	{
		weight: 2,
		arbitrary: fc.record({
			kind: k('main'),
			how: fc.constantFrom<'missing' | 'empty' | 'back'>('missing', 'empty', 'back'),
		}),
	},
	{ weight: 1, arbitrary: fc.record({ kind: k('bytes'), field }) },
	{ weight: 2, arbitrary: fc.record({ kind: k('answer'), who }) },
	{ weight: 1, arbitrary: fc.record({ kind: k('switch'), who, on: fc.boolean() }) },
	{
		weight: 3,
		arbitrary: fc.record({
			kind: k('together'),
			ops: fc.tuple(op, op),
			turns: fc.array(fc.nat({ max: 4 }), { minLength: 1, maxLength: 8 }),
			field,
			who,
		}),
	},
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
	/** Who brought a value back by an undo, and the newest version there was then. */
	const brought = new Map<
		string,
		{ readonly by: Who; readonly gone: number; readonly after: number }
	>();
	/** Whether the value in a device's text is one that the other brought back and it has not read. */
	const unread = (w: Who, f: Field, v: number) => {
		const u = brought.get(`${f}${v}`);
		if (!u || u.by === w) return false;
		const at = new Map(JSON.parse(dev[w]!.d.c.core.base.revision) as Array<[string, number]>);
		return !history(f).some(
			(y) => y.v === v && y.version > u.after && y.version <= (at.get(fileOf(f)) ?? 0),
		);
	};
	/** Values someone chose in a conflict: the end may have one, even if its writer went on. */
	const chose = new Set<string>();
	const author = new Map<number, string>();
	let notes: Array<[string, string]> = [];
	/** The values of a field that the service had, one after the other, and who put each there. */
	const history = (f: Field) => {
		const out: Array<{ by: string; v: number; version: number }> = [];
		for (const y of cloud.versions) {
			const v = y.path === fileOf(f) ? valueIn(read(y.bytes), f) : -1;
			if (v >= 0 && out.at(-1)?.v !== v) out.push({ by: y.by, v, version: y.version });
		}
		return out;
	};
	/**
	 * Undos. `plain`: it took back what was not in the base yet. `shown`: it was in a conflict on screen,
	 * so taking it back is taking theirs.
	 */
	const undid: Array<{ f: Field; back: number; gone: number; plain: boolean; shown: boolean }> = [];
	/** An undo that changed nothing after all: what it took back never reached the service. */
	const nothing = (f: Field, v: number) =>
		undid.some(
			(u) =>
				u.f === f &&
				u.back === v &&
				(u.shown || (u.plain && !history(f).some((y) => y.v === u.gone))),
		);
	/** Every value that was ever in each device's base. */
	const bases = dev.map(() => new Set<string>());
	const follow = (w: Who) => {
		const { core } = dev[w]!.d.c;
		const real = core.setBase.bind(core);
		core.setBase = async (b) => {
			await real(b);
			for (const f of FIELDS) bases[w]!.add(`${f}${valueIn(b.files.get(fileOf(f)) ?? '', f)}`);
		};
	};
	follow(0);
	follow(1);
	const undos: Array<Array<[Field, number, number]>> = [[], []];
	/**
	 * A known limit (cloud-flow.test.ts "goes again"): a value arrived, its answer was lost, and the other
	 * device put the text from before it back. That is the writer's base, so for the writer nothing
	 * happened, and it goes again.
	 */
	const wentAgain = (f: Field, v: number) => {
		const seen = history(f);
		const back = seen.findIndex(
			(y, i) =>
				undid.some((u) => u.f === f && u.back === y.v) &&
				y.by !== author.get(v) &&
				seen.slice(0, i).some((x) => x.v === v),
		);
		return back > 0 && seen.slice(back).some((y) => y.v === v && y.by === author.get(v));
	};
	const lost = () => !cloud.files.get(MAIN)?.bytes.length;
	const lastMain = (before = Infinity) =>
		cloud.versions.filter((y) => y.path === MAIN && y.bytes.length && y.version < before).at(-1)!;
	/** With the switch off: whether the person asked for a save that may still go. */
	const asked = [false, false];
	/** The person asked for a save while the main file was lost: it is put back when it can be. */
	const puts = [false, false];
	const on = [true, true];
	/** The newest version there was when the person agreed to send over bytes that are no text. */
	const agreed = [0, 0];
	let looked = 0;

	const set = (w: Who, f: Field, to: number) => {
		const { d } = dev[w]!;
		const from = valueOf(d, f);
		const text = d.texts()[fileOf(f)]!;
		const at = text.indexOf(`task ${f} `);
		const line = text.slice(at, text.indexOf('\n', text.indexOf('effort', at)));
		d.type(fileOf(f), line, line.replace(/effort \d+d/, `effort ${to}d`));
		// As the wrapper does a moment after typing.
		d.c.core.recount();
		if (!unread(w, f, from)) live.get(f)!.delete(from);
		live.get(f)!.add(to);
	};
	const edit = (w: Who, f: Field, isBad = false) => {
		const d = dev[w]!.d;
		const to = isBad ? BAD + next++ : next++;
		undos[w]!.push([f, valueOf(d, f), to]);
		author.set(to, name(w));
		set(w, f, to);
	};
	const check = () => {
		for (const [i, { d }] of dev.entries()) {
			const s = d.c.status;
			if (s.kind === 'saved') {
				asked[i] = false;
				for (const [p, t] of Object.entries(d.texts())) expect(d.c.core.base.files.get(p)).toBe(t);
			}
			expect(d.texts()[MAIN], 'the main file here').toContain('project demo');
			const c = d.c.conflict;
			for (const x of c?.merge.conflicts ?? []) {
				const theirs = c!.theirs.files.get(x.file) ?? '';
				const n = Number(/effort (\d+)d/.exec(x.theirs ?? '')?.[1]);
				const f = x.subject.kind === 'file' ? null : FIELDS.find((y) => valueIn(theirs, y) === n);
				if (!f) continue;
				const by = history(f).findLast((y) => y.v === n)?.by;
				expect(by, `${f}${n}: a value of the service`).toBeTruthy();
				expect(by, `${f}${n}: in conflict with oneself`).not.toBe(name(i as Who));
			}
		}
		for (const u of cloud.uploads.slice(looked)) {
			expect(u.known, `${u.by} replaced ${u.path} unread`).toBe(true);
			expect(/effort \d{6,}d/.test(u.text), 'errors sent unasked').toBe(false);
			const over = cloud.versions.find((y) => y.version === u.over);
			if (over && lossy(over.bytes)) {
				const same = cloud.versions.find((y) => read(y.bytes) === read(over.bytes))!;
				const until = agreed[u.by === 'a' ? 0 : 1]!;
				expect(same.version, 'over bytes that are no text, unasked').toBeLessThanOrEqual(until);
			}
			if (u.path === MAIN && !over?.bytes.length) putBack(u.version, u.text);
			for (const f of over ? FIELDS.filter((y) => fileOf(y) === u.path) : []) {
				// Saved and undone by the other before this one's base had it: for it, it was always there.
				const v = valueIn(read(over!.bytes), f);
				const back = brought.get(`${f}${v}`);
				if (valueIn(u.text, f) === v || !back || name(back.by) === u.by) continue;
				if (bases[1 - back.by]!.has(`${f}${back.gone}`)) continue;
				if (live.get(f)!.delete(v)) count('undone before the other had it');
			}
		}
		looked = cloud.uploads.length;
	};
	/** Save put the main file back: what its device had not read of the lost one cannot be in it. */
	const putBack = (version: number, now: string) => {
		count('put back');
		const was = read(lastMain(version).bytes);
		for (const f of FIELDS.filter((y) => fileOf(y) === MAIN)) {
			const v = valueIn(was, f);
			if (v === valueIn(now, f) || !live.get(f)!.delete(v)) continue;
			count('put back without the last change');
			// Its device sends it again when it never knew that it had arrived.
			chose.add(`${f}${v}`).add(`${f}${valueIn(now, f)}`);
		}
		notes = notes.filter(([p, line]) => p !== MAIN || !was.includes(line) || now.includes(line));
	};
	const run = async (w: Who, o: Op) => {
		const { c } = dev[w]!.d;
		const flow = c.core.cloud!;
		const { base } = c.core;
		const sent = cloud.uploads.length;
		if (o === 'save') asked[w] = true;
		puts[w] = lost() && (puts[w]! || o === 'save');
		const out = await (o === 'save'
			? c.save()
			: o === 'sync'
				? c.sync()
				: o === 'check'
					? flow.check()
					: flow.saveItself());
		count(`answer ${out.kind}`);
		const now = c.core.base;
		if (
			base.sending &&
			!now.sending &&
			base.revision === now.revision &&
			cloud.uploads.length === sent
		)
			count('old texts forgotten');
		return out;
	};
	const answer = async (w: Who) => {
		const o = await run(w, 'save');
		if (o.kind !== 'confirm' || FIELDS.some((f) => valueOf(dev[w]!.d, f) >= BAD)) return;
		count('saved over invalid bytes');
		agreed[w] = cloud.versions.length;
		await dev[w]!.d.c.save({ anyway: true });
	};
	const flip = (w: Who, to: boolean) => {
		on[w] = to;
		dev[w]!.d.c.setAutoSave(to);
	};
	const resolve = async (w: Who, take: 'ours' | 'theirs') => {
		const { d } = dev[w]!;
		const c = d.c.conflict;
		if (!c) return;
		count('conflict resolved');
		const drop: Array<[Field, number, number]> = [];
		for (const x of c.merge.conflicts) {
			if (x.subject.kind === 'file') {
				count('conflict of whole files');
				for (const f of FIELDS.filter((y) => fileOf(y) === x.file))
					drop.push([f, valueIn(c.theirs.files.get(x.file) ?? '', f), valueOf(d, f)]);
				continue;
			}
			// The task is the one with their value in their file; ours is what is typed there now.
			const n = Number(/effort (\d+)d/.exec(x.theirs ?? '')?.[1]);
			const f = FIELDS.find((y) => valueIn(c.theirs.files.get(x.file) ?? '', y) === n);
			if (f) drop.push([f, n, valueOf(d, f)]);
		}
		const o = await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take })));
		if (o.kind !== 'conflict' && o.kind !== 'cancelled')
			for (const [f, theirs, ours] of drop) {
				const chosen = valueOf(d, f);
				const other = chosen === ours ? theirs : ours;
				if (!unread(w, f, other)) live.get(f)!.delete(other);
				chose.add(`${f}${chosen}`);
			}
	};
	const arrive = () => {
		const n = cloud.late.length;
		const took = cloud.arrive();
		count('late upload taken', took);
		count('late upload refused', n - took);
	};
	const reload = async (w: Who) => {
		const { d } = dev[w]!;
		if (!d.c.core.disposed) await d.c.core.d.flush();
		dev[w]!.d = await d.reload();
		open = dev;
		follow(w);
		flip(w, on[w]!);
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
				const base = dev[s.who]!.d.c.core.base.files.get(fileOf(u[0])) ?? '';
				const plain = valueIn(base, u[0]) === u[1];
				const shown = !!dev[s.who]!.d.c.conflict?.merge.conflicts.some(
					(x) => x.file === fileOf(u[0]) && x.ours?.includes(`effort ${u[2]}d`),
				);
				undid.push({ f: u[0], back: u[1], gone: u[2], plain, shown });
				set(s.who, u[0], u[1]);
				brought.set(`${u[0]}${u[1]}`, {
					by: s.who,
					gone: u[2],
					after: cloud.versions.at(-1)!.version,
				});
				break;
			}
			case 'run': {
				const sent = cloud.uploads.length;
				const quiet =
					s.op !== 'save' && ((lost() && !puts[s.who]) || (!on[s.who] && !asked[s.who]));
				await run(s.who, s.op);
				if (quiet) expect(cloud.uploads.length, 'went by itself').toBe(sent);
				break;
			}
			case 'answer':
				await answer(s.who);
				break;
			case 'switch':
				if (!s.on) count('switch off');
				flip(s.who, s.on);
				break;
			case 'pause':
				if (s.arrives) arrive();
				cloud.late = [];
				time.now += LATE_MS + 1_000;
				break;
			case 'main': {
				if (lost() !== (s.how === 'back')) break;
				count(`main ${s.how}`);
				if (s.how === 'missing') cloud.files.delete(MAIN);
				else cloud.put(MAIN, s.how === 'empty' ? '' : lastMain().bytes);
				break;
			}
			case 'bytes': {
				const f = fileOf(s.field);
				if (f === MAIN && lost()) break;
				count('invalid bytes');
				const line = new TextEncoder().encode(`# note ${next} ?\n`);
				line[line.length - 2] = 0xff;
				notes.push([f, `# note ${next++} \uFFFD\n`]);
				cloud.put(f, new Uint8Array([...cloud.files.get(f)!.bytes, ...line]));
				break;
			}
			case 'together': {
				count('together');
				let n = 0;
				for (const { p } of dev)
					p.latency = async () => {
						const turns = s.turns[n++ % s.turns.length]!;
						if (n === 3) edit(s.who, s.field);
						time.now += 100 * turns;
						for (let i = 0; i < turns; i++) await new Promise((f) => setImmediate(f));
					};
				await Promise.all([run(0, s.ops[0]), run(1, s.ops[1])]);
				for (const { p } of dev) p.latency = null;
				break;
			}
			case 'fault':
				edit(s.who, s.field);
				dev[s.who]!.p.fault = s.fault;
				await run(s.who, s.op);
				dev[s.who]!.p.fault = null;
				break;
			case 'arrive':
				arrive();
				break;
			case 'offline':
			case 'dead':
				dev[s.who]!.p[s.kind] = true;
				break;
			case 'signed-out':
				dev[s.who]!.p.signedOut = true;
				break;
			case 'busy':
				dev[s.who]!.p.busy = 3_000;
				break;
			case 'online':
				dev[s.who]!.p.offline = dev[s.who]!.p.dead = dev[s.who]!.p.signedOut = false;
				break;
			case 'during': {
				const { p, d } = dev[s.who]!;
				const other = (1 - s.who) as Who;
				let n = s.call;
				let closed = false;
				const lands = s.what === 'close-lands';
				if (lands) edit(s.who, s.field);
				p.before = async (call) => {
					if (closed || (lands ? !call.startsWith('put') : n-- !== 0)) return;
					count(`during: ${s.what}`);
					if (s.what === 'edit') edit(s.who, s.field);
					else if (s.what === 'other-saves') {
						edit(other, s.field);
						await run(other, 'save');
					} else if (s.what === 'editor') {
						// An editor without the app: a line of its own, which nobody else touches.
						const f = fileOf(s.field);
						if (f === MAIN && lost()) return;
						notes.push([f, `# note ${next}\n`]);
						const line = new TextEncoder().encode(`# note ${next++}\n`);
						cloud.put(f, new Uint8Array([...cloud.files.get(f)!.bytes, ...line]));
					} else if (s.what === 'drop') {
						p.offline = true;
					} else {
						// The plan keeper stores the text as the page goes.
						await d.c.core.d.flush();
						closed = true;
						p.landsWhenClosed = lands;
						d.dispose();
					}
				};
				await run(s.who, s.op);
				p.before = null;
				p.landsWhenClosed = false;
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
	arrive();
	for (const [i, { p }] of dev.entries()) {
		flip(i as Who, true);
		for (const [what, n] of Object.entries(p.happened)) count(what, n);
		p.offline = p.dead = p.signedOut = false;
		p.busy = null;
	}
	const fix = async (w: Who) => {
		const { d } = dev[w]!;
		for (const f of FIELDS) if (valueOf(d, f) >= BAD) edit(w, f);
		// As the app's runner does after each change.
		await d.runner.checked(d.ws.snapshot().version);
	};
	if (lost()) {
		await fix(0);
		// Nobody brings it back: it is a failure after 10 seconds, and Save puts it back.
		for (let i = 0; i < 2; i++) {
			time.now += MAIN_AGAIN_MS + 1_000;
			await run(0, 'sync');
		}
		if (lost() && !puts[0] && !dev[0]!.d.c.conflict) expect(dev[0]!.d.c.status.kind).toBe('failed');
		if (lost() && dev[0]!.d.c.conflict) cloud.put(MAIN, lastMain().bytes);
		else if (lost()) await answer(0);
		check();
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
			await fix(w);
			if ((await run(w, 'itself')).kind === 'confirm') await answer(w);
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
		const ok = want.includes(v) || chose.has(`${f}${v}`) || nothing(f, v);
		if (!ok && wentAgain(f, v)) count('text sent again over a restore');
		else expect(ok, `${f} ended with ${v}, which was changed (${want})`).toBe(true);
		for (const x of want)
			if (x !== v && !nothing(f, x)) expect.fail(`${f}: ${x} is lost (it is ${v})`);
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
				'during: close-lands',
				'landed after the page closed',
				'dead network',
				'together',
				'old texts forgotten',
				'main missing',
				'main empty',
				'main back',
				'put back',
				'invalid bytes',
				'saved over invalid bytes',
				'switch off',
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
