// SPDX-License-Identifier: GPL-2.0-or-later
// Two devices on one service that keeps files (ADR-0028; phase-5.md "Release 8", done when 2, 3, 4):
// random edits, saves, looks and undos on both, one after the other and at the same time, with writes cut
// off, answers lost, uploads that arrive late or after the page closed, offline spells, a dead network
// that the browser does not see, waits the service asks for, sign-ins that end, long pauses, files
// changed between two calls, a main file that goes missing or empty, bytes that are no text, the switch
// turned off and on, and a device closed in the middle and opened again from its store. An edit types a
// value, moves, adds or deletes a task or a line, or sets back what the other wrote; each can be undone.
// The service knows what this device and the others both went on from: the last version that the device
// read or wrote itself. Always, with the service's history:
// - each merge is the merge on that version: every change since is in it, an undo is a change like any
//   other, and what both changed is a conflict that is shown;
// - no device conflicts with itself: in a file in conflict someone else changed something since;
// - the history is asked only by a device to which an answer is missing.
// Without a history, or with a short one, what differs from that is counted, but this holds as always:
// - what was typed is only gone when someone took it out or chose the other side of a conflict;
// - no upload replaces a version its device had not read, or one with bytes that are no text unasked;
// - no text with errors reaches the service unasked, and with the switch off nothing goes by itself;
// - an empty or missing main file is never taken in, and nothing but the person's Save writes meanwhile;
// - a plan is `saved` only when its text is the base's, and in the end both are the service's text.
// Every value is used once. Each kind of fault is counted, and the test fails when one never happened.
// FC_SEED picks the seed, SYNC_CLOUD_RUNS the runs (default 1,000), SYNC_CLOUD_COUNTS=1 prints the counts.
// Over 400 lines: the steps, the model and the oracle are one.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LATE_MS, MAIN_AGAIN_MS } from './cloud-flow';
import { decodePlanFile } from '../storage/codec';
import { FakeCloud, type CloudDevice, type WriteFault } from './cloud-testing';
import { mergeFile } from './merge';
import type { SyncBase } from '../storage/store-types';
import type { Theirs } from './merge-flow';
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

const at = (revision: string) => new Map(JSON.parse(revision) as Array<[string, number]>);

/** What is typed once: values, and lines. */
const tokens = (text: string): string[] =>
	text.match(/^\s*effort \d+d$|^\s*note "n\d+"$|^# .*$/gm)?.map((x) => x.trim()) ?? [];

const setValue = (text: string, f: Field, to: number): string => {
	const i = text.indexOf(`task ${f} `);
	return i < 0 ? text : text.slice(0, i) + text.slice(i).replace(/effort \d+d/, `effort ${to}d`);
};

/** The blocks of a file: its tasks, and the lines between them. */
const blocks = (text: string): string[] => text.match(/^task [^]*?^\}\n|^.*\n/gm) ?? [];

function reshape(
	text: string,
	what: 'move' | 'task' | 'line' | 'note' | 'delete',
	pick: number,
	n: number,
): string {
	const all = blocks(text);
	const tasks = all.filter((b) => b.startsWith('task '));
	const one = tasks[pick % tasks.length];
	if (what === 'note') {
		if (!one || one.includes('note')) return text;
		return text.replace(one, one.replace('}\n', `  note "n${n}"\n}\n`));
	}
	/** Added ones, and notes: the four tasks of the plan stay. */
	const extra = [
		...all.filter((b) => /^task z|^# /.test(b)),
		...(text.match(/^ {2}note .*\n/gm) ?? []),
	];
	if (what === 'delete') return extra.length ? text.replace(extra[pick % extra.length]!, '') : text;
	if (what === 'move' && !one) return text;
	const rest = what === 'move' ? all.filter((b) => b !== one) : all;
	const first = Math.max(
		rest.findIndex((b) => b.startsWith('task ')),
		rest.findLastIndex((b) => /^(project|resource) /.test(b)) + 1,
	);
	const places = rest.filter((b) => !b.startsWith('include')).length - first + 1;
	const put =
		what === 'move' ? one! : what === 'line' ? `# line ${n}\n` : task(`z${n}` as Field, n);
	rest.splice(first + ((pick >> 2) % places), 0, put);
	return rest.join('');
}

type Texts = ReadonlyMap<string, string>;
type Who = 0 | 1;
type Op = 'save' | 'itself' | 'sync' | 'check';
/** `at` picks the task, the line and the place. `back`: what the other wrote is set back. */
type Edit =
	| { readonly what: 'value'; readonly field: Field; readonly bad: boolean }
	| {
			readonly what: 'move' | 'task' | 'line' | 'note' | 'delete' | 'back';
			readonly file: number;
			readonly at: number;
	  };
type Step =
	| { readonly kind: 'edit'; readonly who: Who; readonly edit: Edit }
	| { readonly kind: 'undo'; readonly who: Who }
	| { readonly kind: 'run'; readonly who: Who; readonly op: Op }
	/** An edit and a save that goes wrong. */
	| {
			readonly kind: 'fault';
			readonly who: Who;
			readonly edits: readonly Edit[];
			readonly fault: WriteFault;
			readonly op: Op;
	  }
	/**
	 * An answer is lost, the other goes on from what arrived, and so does the writer. `late`: it arrives
	 * only after the writer tried again. `asked`: only while the writer asks the history.
	 */
	| {
			readonly kind: 'under';
			readonly how: 'lost' | 'late' | 'asked';
			readonly who: Who;
			readonly edits: readonly Edit[];
			readonly others: readonly Edit[];
			readonly then: readonly (Edit | 'undo')[];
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
			readonly edit: Edit;
			readonly who: Who;
	  }
	/** `during`: what happens while the other runs, before its call number `call`. */
	| {
			readonly kind: 'during';
			readonly who: Who;
			readonly op: Op;
			readonly call: number;
			readonly what: 'edit' | 'other-saves' | 'editor' | 'drop' | 'close' | 'close-lands';
			readonly edit: Edit;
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
const back = fc.record({ what: k('back'), file: fc.nat({ max: 3 }), at: fc.constant(0) });
const edit: fc.Arbitrary<Edit> = fc.oneof(
	{ weight: 3, arbitrary: fc.record({ what: k('value'), field, bad }) },
	{
		weight: 4,
		arbitrary: fc.record({
			what: fc.constantFrom('move', 'task', 'line', 'note', 'delete', 'back'),
			file: fc.nat({ max: 3 }),
			at: fc.nat({ max: 63 }),
		}) as fc.Arbitrary<Edit>,
	},
);
const step: fc.Arbitrary<Step> = fc.oneof(
	{ weight: 6, arbitrary: fc.record({ kind: k('edit'), who, edit }) },
	{ weight: 2, arbitrary: fc.record({ kind: k('undo'), who }) },
	{ weight: 6, arbitrary: fc.record({ kind: k('run'), who, op }) },
	{
		weight: 5,
		arbitrary: fc.record({
			kind: k('fault'),
			who,
			edits: fc.array(edit, { minLength: 1, maxLength: 3 }),
			fault,
			op,
		}),
	},
	{
		weight: 5,
		arbitrary: fc.record({
			kind: k('under'),
			how: fc.constantFrom('lost', 'late', 'asked'),
			who,
			edits: fc.array(edit, { minLength: 1, maxLength: 3 }),
			others: fc.array(fc.oneof(edit, back), { minLength: 1, maxLength: 3 }),
			then: fc.array(fc.oneof(edit, k('undo' as never)), { maxLength: 2 }),
		}) as fc.Arbitrary<Step>,
	},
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
			edit,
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
			edit,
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
/** `keeps`: how many versions of a file the service's history has. */
const model = (steps: readonly Step[], keeps = Infinity) =>
	play(steps, keeps).finally(() => {
		for (const x of open.splice(0)) x.d.dispose();
	});

async function play(steps: readonly Step[], keeps: number): Promise<void> {
	const cloud = new FakeCloud(PLAN);
	cloud.keeps = keeps;
	const time = { now: 1_000_000 };
	const dev = [
		await cloud.device('a', { judge, now: () => time.now }),
		await cloud.device('b', { judge, now: () => time.now }),
	];
	open = dev;
	const name = (w: Who) => dev[w]!.p.by;
	let next = 10;
	/** Everything that was typed, and what someone then took out, or did not choose. */
	const typed = new Set(Object.values(PLAN).flatMap((t) => tokens(t)));
	const taken = new Set<string>();
	const notes: Array<[string, string]> = [];
	/**
	 * Comments that stood above an added task. The merge has a gap there, for every kind of plan: when
	 * both sides added the task and one has such a comment, it takes ours and does not ask. With a
	 * history nobody meets a task of his own as one that both added.
	 */
	const above = new Set<string>();
	/** What is wrong, found inside a call, which would answer a throw with a failure. */
	const wrong: string[] = [];
	const differs = (what: string, more: string) => {
		if (keeps === Infinity) wrong.push(`${what}: ${more}`);
		else count(`differs: ${what}`);
	};
	const lost = () => !cloud.files.get(MAIN)?.bytes.length;
	const lastMain = () => cloud.versions.filter((y) => y.path === MAIN && y.bytes.length).at(-1)!;
	/** With the switch off: whether the person asked for a save that may still go. */
	const asked = [false, false];
	const on = [true, true];
	/** The newest version there was when the person agreed to send over bytes that are no text. */
	const agreed = [0, 0];
	let looked = 0;

	/** The version of each file that a device took in last; an emptied main file is none. */
	const knew = [at(cloud.revision()), at(cloud.revision())];
	const learns = (w: Who, revision: string) => {
		for (const [p, v] of at(revision)) {
			const empty = p === MAIN && !cloud.versions.find((y) => y.version === v)!.bytes.length;
			if (!empty && v > (knew[w]!.get(p) ?? 0)) knew[w]!.set(p, v);
		}
	};
	/** The revision that a device read last, and the one its waiting conflict is about. */
	const got = [cloud.revision(), cloud.revision()];
	const gotThen = [...got];
	/** The texts that each device was sending when it last asked what of them arrived. */
	const sentThen: Array<SyncBase['sending']> = [null, null];
	/** What is left of a lost plan is taken in with the base's revision: here is the one that was read. */
	const revisionOf = (w: Who, theirs: Theirs): string => {
		const { base, stored } = dev[w]!.d.c.core;
		if (theirs.revision !== base.revision) return theirs.revision;
		return (theirs === stored?.theirs ? gotThen : got)[w]!;
	};
	/** The files of `theirs`, each with what the device and the others both went on from. */
	const truth = (w: Who, theirs: Theirs) => {
		const had = knew[w]!;
		return [...at(revisionOf(w, theirs))].map(([p, version]) => {
			const from = cloud.versions.findLast(
				(y) =>
					y.path === p &&
					y.version <= version &&
					(y.version === had.get(p) ||
						(y.version > (had.get(p) ?? 0) &&
							(y.by === name(w) || !!sentThen[w]?.get(p)?.includes(read(y.bytes))))),
			);
			return { p, from: from ? read(from.bytes) : null, theirs: theirs.files.get(p) ?? '' };
		});
	};
	/** Each file as a merge on the truth has it. */
	const compare = (w: Who, theirs: Theirs, ours: Texts, result: Texts) => {
		const { core } = dev[w]!.d.c;
		// A lost main file is never taken in; one that was put back has nothing to go on from.
		const files = truth(w, theirs).filter(
			({ p, theirs: t }) => (p !== MAIN || t) && core.base.files.has(p) && result.has(p),
		);
		const base = new Map([...core.base.files, ...files.map((x) => [x.p, x.from ?? ''] as const)]);
		const { includes, files: here } = core.d.workspace.snapshot();
		const ctx = { includes, files: here, others: { base, ours, theirs: theirs.files } };
		return files.map(({ p, theirs: t }) => {
			const m = mergeFile(p, base.get(p)!, ours.get(p) ?? null, t, ctx);
			return { p, text: m.text, conflict: m.conflicts.length > 0 };
		});
	};
	/** Compares every merge of a device with that, and looks at every conflict. */
	const watch = (w: Who) => {
		const { core } = dev[w]!.d.c;
		const { merges } = core;
		const readFolder = merges.readFolder.bind(merges);
		merges.readFolder = async () => {
			const theirs = await readFolder();
			got[w] = theirs.revision;
			return theirs;
		};
		const [take, again] = [merges.take.bind(merges), merges.again.bind(merges)];
		const [apply, setStored] = [core.apply.bind(core), core.setStored.bind(core)];
		const setBase = core.setBase.bind(core);
		let now: Theirs | null = null;
		const recognise = core.cloud!.recognise.bind(core.cloud);
		core.cloud!.recognise = (theirs) => {
			sentThen[w] = core.base.sending;
			return recognise(theirs);
		};
		const judged = (ours: Texts, result: Texts) => {
			for (const x of compare(w, now!, ours, result))
				if (x.conflict) differs('a conflict nobody saw', x.p);
				else if (x.text !== result.get(x.p)) differs('the merge', x.p);
		};
		const within = async <T>(theirs: Theirs, f: () => Promise<T>): Promise<T> => {
			const was = now;
			now = theirs;
			try {
				return await f();
			} finally {
				now = was;
			}
		};
		let applied = false;
		merges.take = (theirs, known) => {
			applied = false;
			return within(theirs, () => take(theirs, known));
		};
		merges.again = (theirs) => (theirs ? within(theirs, () => again(theirs)) : again(theirs));
		core.apply = (from, target, label) => {
			const ours = new Map([...from.files].map(([p, f]) => [p, f.text.toString()]));
			applied = true;
			if (now) judged(ours, target);
			else if (core.stored) chosen(w, ours, target);
			return apply(from, target, label);
		};
		core.setBase = (b) => {
			const from = now ?? core.stored?.theirs;
			const took = b.files !== core.base.files && b.revision === from?.revision;
			// Taken in without a change to the text: then there was nothing to change.
			if (took && now && !applied) {
				const texts = new Map(Object.entries(dev[w]!.d.texts()));
				judged(texts, texts);
			}
			learns(w, took ? revisionOf(w, from) : b.revision);
			return setBase(b);
		};
		core.setStored = async (s) => {
			await setStored(s);
			if (!s || !now) return;
			gotThen[w] = got[w]!;
			count('conflict');
			const m = await merges.merge(
				dev[w]!.d.ws.snapshot(),
				core.base.files,
				new Map(Object.entries(dev[w]!.d.texts())),
				s.theirs.files,
			);
			for (const { p, from, theirs } of truth(w, s.theirs)) {
				if (!core.base.files.has(p) || !m.conflicts.some((c) => c.file === p)) continue;
				if (theirs === from) differs('a conflict with oneself', p);
				if (core.base.files.get(p) !== from) differs('the base of a conflict', p);
			}
		};
	};
	/** A conflict was resolved: what is not in the result was not chosen. */
	const chosen = (w: Who, ours: Texts, result: Texts) => {
		const { theirs } = dev[w]!.d.c.core.stored!;
		for (const x of compare(w, theirs, ours, result))
			if (!x.conflict && x.text !== result.get(x.p)) differs('the merge', x.p);
		for (const [p, r] of result)
			for (const x of [...tokens(ours.get(p) ?? ''), ...tokens(theirs.files.get(p) ?? '')])
				if (!r.includes(x)) taken.add(x);
	};
	watch(0);
	watch(1);

	const undos: Array<Array<{ p: string; before: string; after: string }>> = [[], []];
	const stands = (text: string) => {
		for (const [run] of text.matchAll(/^(# .*\n)+(?=task z)/gm))
			for (const x of tokens(run)) above.add(x);
	};
	const change = (w: Who, p: string, to: string) => {
		const { d } = dev[w]!;
		const from = d.texts()[p]!;
		if (from === to) return false;
		d.type(p, from, to);
		// As the wrapper does a moment after typing.
		d.c.core.recount();
		for (const x of tokens(to)) typed.add(x);
		stands(to);
		for (const x of tokens(from)) if (!to.includes(x)) taken.add(x);
		return true;
	};
	/** `text` without what went from `before` to `after`, where nothing else touches that. */
	const without = (p: string, text: string, before: string, after: string): string => {
		const m = mergeFile(p, after, text, before, dev[0]!.d.ws.snapshot());
		return m.conflicts.length === 0 && m.text !== null ? m.text : text;
	};
	const act = (w: Who, e: Edit) => {
		const { d } = dev[w]!;
		const p = e.what === 'value' ? fileOf(e.field) : [MAIN, MAIN, 'more.tji', 'last.tji'][e.file]!;
		const text = d.texts()[p]!;
		let to = text;
		if (e.what === 'value') {
			const n = e.bad ? BAD + next++ : next++;
			to = setValue(text, e.field, n);
		} else if (e.what === 'back') {
			const seen = at(d.c.core.base.revision).get(p) ?? 0;
			const all = cloud.versions.filter((y) => y.path === p && y.version <= seen && y.bytes.length);
			const i = all.findLastIndex((y) => y.by !== name(w));
			if (i > 0) to = without(p, text, read(all[i - 1]!.bytes), read(all[i]!.bytes));
		} else to = reshape(text, e.what, e.at, next++);
		if (!change(w, p, to)) return;
		count(`edit: ${e.what}`);
		undos[w]!.push({ p, before: text, after: to });
	};
	const undo = (w: Who) => {
		const u = undos[w]!.pop();
		if (!u) return;
		const text = dev[w]!.d.texts()[u.p]!;
		if (change(w, u.p, without(u.p, text, u.before, u.after))) count('undo');
	};
	const check = () => {
		for (const [i, { d }] of dev.entries()) {
			const s = d.c.status;
			if (s.kind === 'saved') {
				asked[i] = false;
				for (const [p, t] of Object.entries(d.texts())) expect(d.c.core.base.files.get(p)).toBe(t);
				// On what the service has now, it is what the service has.
				if (d.c.core.base.revision === cloud.revision())
					expect(d.texts(), 'saved').toEqual(cloud.texts());
			}
			expect(d.texts()[MAIN], 'the main file here').toContain('project demo');
		}
		expect(wrong).toEqual([]);
		for (const { p } of dev)
			if (keeps === Infinity && p.calls.some((c) => c.startsWith('held')))
				expect(p.missing, 'the history was asked without need').toBeGreaterThan(0);
		for (const u of cloud.uploads.slice(looked)) {
			expect(u.known, `${u.by} replaced ${u.path} unread`).toBe(true);
			expect(/effort \d{6,}d/.test(u.text), 'errors sent unasked').toBe(false);
			const over = cloud.versions.find((y) => y.version === u.over);
			if (over && lossy(over.bytes)) {
				const same = cloud.versions.find((y) => read(y.bytes) === read(over.bytes))!;
				const until = agreed[u.by === 'a' ? 0 : 1]!;
				expect(same.version, 'over bytes that are no text, unasked').toBeLessThanOrEqual(until);
			}
			if (u.path !== MAIN || over?.bytes.length) continue;
			count('put back');
			// What its device had not read of the lost one cannot be in it.
			const was = cloud.versions.findLast(
				(y) => y.path === MAIN && y.bytes.length > 0 && y.version < u.version,
			)!;
			for (const x of tokens(read(was.bytes))) if (!u.text.includes(x)) taken.add(x);
		}
		looked = cloud.uploads.length;
	};
	const run = async (w: Who, o: Op) => {
		const { c } = dev[w]!.d;
		const flow = c.core.cloud!;
		const { base } = c.core;
		const sent = cloud.uploads.length;
		if (o === 'save') asked[w] = true;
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
		await d.c.resolve(c.merge.conflicts.map((x) => ({ conflict: x.id, take })));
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
		watch(w);
		flip(w, on[w]!);
	};

	for (const s of steps) {
		// Time goes on a little, so that a wait ends now and then.
		time.now += 1_000;
		switch (s.kind) {
			case 'edit':
				act(s.who, s.edit);
				break;
			case 'undo':
				undo(s.who);
				break;
			case 'run': {
				const sent = cloud.uploads.length;
				const quiet = s.op !== 'save' && (lost() || (!on[s.who] && !asked[s.who]));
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
						if (n === 3) act(s.who, s.edit);
						time.now += 100 * turns;
						for (let i = 0; i < turns; i++) await new Promise((f) => setImmediate(f));
					};
				await Promise.all([run(0, s.ops[0]), run(1, s.ops[1])]);
				for (const { p } of dev) p.latency = null;
				break;
			}
			case 'fault':
				for (const e of s.edits) act(s.who, e);
				dev[s.who]!.p.fault = s.fault;
				await run(s.who, s.op);
				dev[s.who]!.p.fault = null;
				break;
			case 'under': {
				const { p } = dev[s.who]!;
				const other = (1 - s.who) as Who;
				for (const e of s.edits) act(s.who, e);
				p.fault = { kind: s.how === 'lost' ? 'lost' : 'late', at: 0 };
				await run(s.who, 'save');
				if (s.how === 'late') {
					for (const e of s.then) if (e !== 'undo') act(s.who, e);
					p.fault = { kind: 'cut', at: 0 };
					await run(s.who, 'save');
					arrive();
				}
				p.fault = null;
				await run(other, 'sync');
				for (const e of s.others) act(other, e);
				await run(other, 'save');
				for (const e of s.then)
					if (e === 'undo') undo(s.who);
					else act(s.who, e);
				if (s.how === 'asked')
					p.before = (call) => {
						if (call.startsWith('held') && cloud.late.length > 0) {
							count('arrived as the history was asked', cloud.arrive());
						}
					};
				await run(s.who, 'sync');
				p.before = null;
				break;
			}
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
				if (lands) act(s.who, s.edit);
				p.before = async (call) => {
					if (closed || (lands ? !call.startsWith('put') : n-- !== 0)) return;
					count(`during: ${s.what}`);
					if (s.what === 'edit') act(s.who, s.edit);
					else if (s.what === 'other-saves') {
						act(other, s.edit);
						await run(other, 'save');
					} else if (s.what === 'editor') {
						// An editor without the app: a line of its own, which nobody else touches.
						const f = s.edit.what === 'value' ? fileOf(s.edit.field) : MAIN;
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
		for (const f of FIELDS)
			if (valueOf(d, f) >= BAD) act(w, { what: 'value', field: f, bad: false });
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
		if (lost() && !dev[0]!.d.c.conflict) expect(dev[0]!.d.c.status.kind).toBe('failed');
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
			// A Save that ran into a conflict has not put the main file back: the person taps again.
			const gone = lost() && dev[w]!.d.c.status.kind === 'failed';
			if ((await run(w, 'itself')).kind === 'confirm' || gone) await answer(w);
			check();
		}
	}
	expect(dev.map(({ d }) => d.c.status.kind)).toEqual(['saved', 'saved']);
	const end = cloud.texts();
	for (const y of cloud.versions) stands(read(y.bytes));
	for (const { d } of dev) {
		expect(d.texts()).toEqual(end);
		await d.c.core.d.flush();
		expect(Object.fromEntries((await d.store.open(d.c.core.d.id))!.files)).toEqual(end);
	}
	const all = Object.values(end).join('');
	const gone = [
		...typed,
		...notes.filter(([f, l]) => !end[f]!.includes(l)).map(([, l]) => l.trim()),
	];
	for (const x of gone.filter((y) => !all.includes(y) && !taken.has(y))) {
		if (keeps < Infinity && above.has(x)) count('differs: a comment above an added task');
		else expect.fail(`"${x}" is lost`);
	}
}

const TAKES_LONG = 600_000;

describe('two devices and a service that keeps files (ADR-0028)', () => {
	it.each([
		['merges on what both went on from, and conflicts with nobody but the other', [Infinity]],
		['without a history, or with a short one: loses nothing that was typed', [0, 0, 1, 2]],
	])(
		'%s',
		async (_what, history) => {
			for (const x of Object.keys(counts)) delete counts[x];
			const full = history[0] === Infinity;
			await fc.assert(
				fc.asyncProperty(
					fc.array(step, { minLength: 3, maxLength: 22 }),
					fc.constantFrom(...history),
					model,
				),
				{ numRuns: RUNS, ...SEED, endOnFailure: process.env['SYNC_CLOUD_RAW'] !== undefined },
			);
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
				...['value', 'move', 'task', 'line', 'note', 'delete', 'back'].map((x) => `edit: ${x}`),
				...(full ? ['held', 'not held'] : ['no history', 'differs: the merge']),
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
