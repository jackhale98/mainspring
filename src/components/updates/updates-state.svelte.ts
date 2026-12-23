// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Asking for updates and taking them in (phase-5.md, release 4a; ADR-0024): what the sheet shows and does.
 *
 * - **Asking.** Everyone's link is made before it is pressed: a mail link has to be there on the press,
 *   and Safari copies only within it. Pressing Email or Copy notes that the person was asked.
 * - **A round** is one status date: a link made again on the same day belongs to the same round, so its
 *   answer takes the place of an earlier one.
 * - **Taking in.** The answers are checked on the text as it is (updates/review.ts), again whenever the
 *   text moves; what the person ticked or unticked stays as they left it. What is ticked goes to the
 *   dispatcher as one `batch`.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { createTimeZoneHost } from '../../engine/timezone';
import { workingTimeFor } from '../../lib/gantt/context';
import { memoZones } from '../../lib/gantt/zones';
import { shownScenario } from '../../lib/schedule/finish';
import { sitePath } from '../../lib/site-path';
import type { AppState } from '../../lib/state/app.svelte';
import { browserStorage, readPref, writePref } from '../../lib/state/storage';
import { updatesStrings as S } from '../../lib/strings-updates';
import {
	askLink,
	people,
	statusDay,
	type Asked,
	type Made,
	type Person,
} from '../../lib/updates/ask';
import { readReply } from '../../lib/updates/codec';
import {
	effective,
	intentsOf,
	meet,
	offerKey,
	reviewReply,
	type Offer,
	type Review,
	type ReviewSource,
	type TaskReview,
} from '../../lib/updates/review';
import {
	keepAsked,
	keepTaken,
	newRound,
	planOf,
	readRounds,
	type AskedPerson,
	type Round,
} from '../../lib/updates/round';
import type { LinkProblem, Reply } from '../../lib/updates/types';

const zones = memoZones(createTimeZoneHost());
const storage = browserStorage();
const REPLY_TO = 'mainspring.updatesReplyTo';

export interface AskRow {
	readonly person: Person;
	/** When they were asked last, as a day, and whether their answer was taken in. */
	readonly asked: { readonly day: number; readonly answered: boolean } | null;
}

export class UpdatesState {
	readonly #app: AppState;
	replyTo = $state(readPref(storage, REPLY_TO) ?? '');
	/** Tasks taken out of a person's link. */
	readonly #out = new SvelteSet<string>();
	readonly links = new SvelteMap<string, Made>();
	/** Counts up when rounds were written: storage does not say so. */
	#written = $state(0);
	readonly #rounds = $derived.by((): readonly Round[] => {
		void this.#written;
		return readRounds(storage, this.#app.planKey);
	});
	/** The number of a round nobody was asked in yet: of one plan and one status date. */
	#fresh = { of: '', round: 0 };

	reply = $state.raw<Reply | null>(null);
	problem = $state.raw<LinkProblem | null>(null);
	/** The plan in this browser that asked, when it is not the one open. Until a plan is open nobody knows. */
	readonly elsewhere = $derived.by((): string | null => {
		const open = this.#app.planKey;
		if (!this.reply || open === '') return null;
		void this.#written;
		const plan = planOf(storage, this.reply.round, open);
		return plan === open ? null : plan;
	});
	review = $state.raw<Review | null>(null);
	/** The plan `review` was made from: nothing is written to a later one unseen. */
	#reviewed: ReviewSource | null = null;
	/** Ticked or unticked by hand, over what the review starts with. */
	readonly #hand = new SvelteMap<string, boolean>();
	failed = $state<'changed' | 'refused' | null>(null);

	constructor(app: AppState) {
		this.#app = app;
		$effect(() => this.#makeLinks());
		$effect(() => this.#check());
	}

	readonly source = $derived.by((): ReviewSource | null => {
		const result = this.#app.run?.lastGood?.result ?? null;
		const { index, workspace } = this.#app;
		const scenario = result && shownScenario(result);
		const wt = workingTimeFor(result, zones);
		if (!result?.project || !scenario || !wt || !index || !workspace) return null;
		const snap = workspace.snapshot();
		// Until the text is read again: the checks need both of one version.
		if (snap.version !== index.version) return null;
		const cal = {
			startEpoch: Date.parse(result.project.start) / 1000,
			env: { zone: result.project.timezone, zones },
		};
		return { result, scenario, writes: this.#app.scenarios.writes, index, wt, cal, snap, zones };
	});

	readonly day = $derived.by(() => (this.source ? statusDay(this.source) : 0));
	readonly #round = $derived.by((): number => {
		const last = this.#rounds[0];
		if (last?.day === this.day) return last.round;
		const of = `${this.#app.planKey} ${this.day}`;
		if (this.#fresh.of !== of) this.#fresh = { of, round: newRound() };
		return this.#fresh.round;
	});
	#last(id: string): { round: Round; person: AskedPerson } | null {
		for (const round of this.#rounds) {
			const person = round.people.find((p) => p.id === id);
			if (person) return { round, person };
		}
		return null;
	}
	readonly rows = $derived.by((): readonly AskRow[] => {
		if (!this.source) return [];
		const now = people(this.source);
		const here = new Set(now.map((p) => p.id));
		// Asked in the last round, and with nothing to ask now: whether they answered still counts.
		const before = (this.#rounds[0]?.people ?? [])
			.filter((p) => !here.has(p.id))
			.map((p): Person => ({ id: p.id, name: p.name, tasks: [] }));
		return [...now, ...before].map((person) => {
			const last = this.#last(person.id);
			return {
				person,
				asked: last && { day: last.round.day, answered: last.person.taken !== null },
			};
		});
	});

	isIn(p: Person, t: Asked): boolean {
		return !this.#out.has(`${p.id} ${t.ref}`);
	}
	setIn(p: Person, t: Asked, on: boolean): void {
		const key = `${p.id} ${t.ref}`;
		if (on) this.#out.delete(key);
		else this.#out.add(key);
	}
	setReplyTo(to: string): void {
		this.replyTo = to.trim();
		writePref(storage, REPLY_TO, this.replyTo);
	}

	/** The person's address in the plan, '' without one. */
	emailOf(id: string): string {
		const sites = this.source?.index.resources.get(id)?.attrs ?? [];
		const v = sites.filter((a) => a.keyword === 'email').at(-1)?.parsed;
		return v?.kind === 'string' ? v.value : '';
	}

	get planName(): string {
		return this.source?.result.project?.name ?? '';
	}

	#makeLinks(): (() => void) | void {
		// Not while the sheet is closed: every edit would make them all again.
		if (this.reply || !this.source || !this.#app.updatesAsk) return;
		const round = {
			round: this.#round,
			day: this.day,
			planName: this.planName,
			replyTo: this.replyTo,
		};
		const page = new URL(sitePath('update/'), location.href).href;
		const all = this.rows.map(({ person }) => ({
			...person,
			tasks: person.tasks.filter((t) => this.isIn(person, t)),
		}));
		let stopped = false;
		void (async () => {
			for (const p of all) {
				const made = p.tasks.length > 0 ? await askLink(page, round, p) : null;
				if (stopped) return;
				if (made && made.tasks.length > 0) this.links.set(p.id, made);
				else this.links.delete(p.id);
			}
		})();
		return () => (stopped = true);
	}

	/** The person's link was sent or copied. */
	asked(p: Person): void {
		const made = this.links.get(p.id);
		if (!made) return;
		const tasks = made.tasks.map((t) => [t.id, t.name] as const);
		const who = { id: p.id, name: p.name, tasks };
		keepAsked(storage, this.#app.planKey, { round: this.#round, day: this.day }, who);
		this.#written++;
	}

	/** Reads what someone sent back, as a link or as the text of a mail. */
	async read(text: string): Promise<void> {
		this.close();
		const r = await readReply(text);
		if (!r.ok) {
			this.problem = r.problem;
			return;
		}
		this.reply = r.value;
	}
	/** Back to the people. */
	close(): void {
		this.reply = null;
		this.review = null;
		this.problem = null;
		this.failed = null;
		this.#hand.clear();
	}
	async openPlan(): Promise<void> {
		const key = this.elsewhere;
		if (key === null) return;
		await (key.startsWith('ws:') ? this.#app.openStored(key.slice(3)) : this.#app.openSample(key));
	}

	#check(): (() => void) | void {
		const { reply, source } = this;
		if (!reply || !source || this.elsewhere !== null) return;
		let stopped = false;
		void reviewReply(source, reply, this.#rounds, S.words, () => stopped).then((r) => {
			if (stopped || !r) return;
			this.#reviewed = source;
			this.review = r;
		});
		return () => (stopped = true);
	}

	readonly ticked = $derived.by((): ReadonlySet<string> => {
		const out = new Set<string>();
		for (const t of this.review?.tasks ?? []) {
			for (const o of t.offers) {
				const key = offerKey(t, o);
				if (this.#hand.get(key) ?? o.ticked) out.add(key);
			}
		}
		return out;
	});
	/** The offers of a task as they stand with what is ticked. */
	offers(t: TaskReview): ReadonlyArray<{ readonly key: string; readonly offer: Offer }> {
		return t.offers.flatMap((o) => {
			const offer = effective(t, o, this.ticked);
			return offer ? [{ key: offerKey(t, o), offer }] : [];
		});
	}
	readonly count = $derived.by(() => {
		let n = 0;
		for (const t of this.review?.tasks ?? []) {
			for (const { key, offer } of this.offers(t)) {
				if (offer.refused === null && this.ticked.has(key)) n++;
			}
		}
		return n;
	});
	/** The task that has the same days ticked. */
	clash(t: TaskReview, o: Offer): string | null {
		if (!o.spans) return null;
		for (const x of this.review?.tasks ?? []) {
			const days = x === t ? undefined : x.offers.find((y) => y.kind === 'days');
			if (days?.spans && this.ticked.has(offerKey(x, days)) && meet(days.spans, o.spans)) {
				return x.name;
			}
		}
		return null;
	}
	tick(t: TaskReview, o: Offer, on: boolean): void {
		this.failed = null;
		this.#hand.set(offerKey(t, o), on);
		if (!on || !o.spans) return;
		// One day is recorded for one task: the one just ticked.
		for (const x of this.review?.tasks ?? []) {
			const days = x === t ? undefined : x.offers.find((y) => y.kind === 'days');
			if (days?.spans && meet(days.spans, o.spans)) this.#hand.set(offerKey(x, days), false);
		}
	}

	/** Writes what is ticked, as one edit. True when the answer is dealt with. */
	async take(): Promise<boolean> {
		const { review, source } = this;
		if (!review || this.#app.readOnly) return false;
		this.failed = null;
		// The review of the text as it is now is on its way.
		if (!source || source !== this.#reviewed) {
			this.failed = 'changed';
			return false;
		}
		const { intents, shared, given } = intentsOf(review, this.ticked);
		const name = review.person?.name ?? '';
		if (intents.length > 0) {
			const o = await this.#app.edits?.dispatch(
				{ type: 'batch', intents },
				{
					label: { text: S.label(name), approx: false },
					basedOn: source.index.version,
					confirmShared: shared,
				},
			);
			if (o?.status !== 'applied' && o?.status !== 'noop') {
				this.failed = 'refused';
				return false;
			}
		}
		if (review.person) {
			keepTaken(storage, this.#app.planKey, review.reply, review.person.id, given);
			this.#written++;
		}
		this.close();
		return true;
	}
}
