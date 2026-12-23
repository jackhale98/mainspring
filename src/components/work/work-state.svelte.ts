// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the Work view shows and does (phase-5.md 5.1, ADR-0022). The items come from the newest good
 * schedule; a move is the `progress` action through the edit dispatcher (one `complete` statement, one
 * undo step), and nothing here schedules. Between the edit and the engine's answer the moved card
 * already stands where it goes: `#moved` holds what was recorded and the text version that holds it,
 * and any result made from that version or a later one replaces it. Until then the text decides as soon
 * as it is read again, so an undo takes the card back even while the plan does not schedule.
 */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { createTimeZoneHost } from '../../engine/timezone';
import { workingTimeFor } from '../../lib/gantt/context';
import { resourceOrder } from '../../lib/gantt/resource-order';
import { placeholdersOf } from '../../lib/resources/placeholders';
import { memoZones } from '../../lib/gantt/zones';
import { readField } from '../../lib/inspector/field';
import { scenarioChain } from '../../lib/schedule/scenarios';
import { assignable } from '../../lib/inspector/task';
import { peopleByLogin } from '../../lib/issues/links';
import { shownScenario } from '../../lib/schedule/finish';
import type { AppState } from '../../lib/state/app.svelte';
import { browserStorage } from '../../lib/state/storage';
import type { GitHubLocation } from '../../lib/storage/types';
import { workStrings as S } from '../../lib/strings-work';
import type { TaskId } from '../../lib/tjp/index';
import { nowOf, percentFor, withRecorded, workItems } from '../../lib/work/items';
import { mine } from '../../lib/work/mine';
import {
	DEFAULT_WORK_SEGMENT,
	readWorkPerson,
	readWorkSegment,
	WORK_SEGMENTS,
	writeWorkPerson,
	writeWorkSegment,
} from '../../lib/work/prefs';
import {
	COLUMNS,
	MINE_GROUPS,
	type BoardColumn,
	type WorkItem,
	type WorkSegment,
} from '../../lib/work/types';
import { GanttActor } from '../gantt/actor.svelte';
import type { CardGroup } from './types';

export type WorkGroup = CardGroup<WorkItem>;

export interface WorkPerson {
	readonly id: string;
	readonly name: string;
	/** Their place among the plan's resources, for the avatar's colour. */
	readonly index: number;
	/** Stands for somebody not chosen yet (lib/resources/placeholders.ts). */
	readonly placeholder?: boolean;
}

/** The stepper's burst on a task: one edit, one undo step. */
export const progressKey = (task: TaskId): string => `work:complete:${task}`;

const zones = memoZones(createTimeZoneHost());
const storage = browserStorage();

export class WorkState {
	#segment = $state<WorkSegment>(DEFAULT_WORK_SEGMENT);
	/** The repository of the plan, whose issues are the third part; null for a plan that is not on GitHub. */
	readonly github = $derived.by((): GitHubLocation | null => {
		const l = this.#app.planLocation;
		return l?.kind === 'github' ? l : null;
	});
	readonly segments = $derived.by(() =>
		WORK_SEGMENTS.filter((s) => s !== 'issues' || this.github !== null),
	);
	/** The part shown: a plan that left GitHub has no issues to show. */
	readonly segment = $derived.by((): WorkSegment =>
		this.segments.includes(this.#segment) ? this.#segment : DEFAULT_WORK_SEGMENT,
	);
	/** Whose work was chosen; the plan may not have them any more (`person`). */
	#chosen = $state<string | null>(null);
	/** The opened row. */
	open = $state<TaskId | null>(null);
	/** Its record of work is open; kept here, as recording can move the task to another group. */
	recording = $state(false);
	/** Groups shut or opened by hand: Later and Done start shut. */
	readonly #toggled = new SvelteSet<string>();
	/** The board's filter: the tasks it keeps, or null without one. */
	kept = $state.raw<ReadonlySet<TaskId> | null>(null);
	/** The task a press just sent to Done or Not started (WorkView: a swiped board stays where it is). */
	leaving: TaskId | null = null;
	readonly #moved = new SvelteMap<TaskId, { percent: number; version: number }>();
	#plan = $state('');
	readonly #app: AppState;
	readonly #actor: GanttActor;

	constructor(app: AppState) {
		this.#app = app;
		this.#actor = new GanttActor({
			app,
			shown: () => app.inspector.view ?? { result: this.result, analysis: null },
		});
	}

	get app(): AppState {
		return this.#app;
	}
	get plan(): string {
		return this.#plan;
	}
	/** Another plan opened: what it remembers. */
	use(plan: string): void {
		this.#plan = plan;
		this.#segment = readWorkSegment(storage, plan);
		this.#chosen = readWorkPerson(storage, plan);
		this.open = null;
		this.recording = false;
		this.#toggled.clear();
		this.#moved.clear();
	}
	/** The same plan under another key (a sample's copy). */
	rekey(plan: string): void {
		this.#plan = plan;
	}

	readonly #run = $derived.by(() => this.#app.run?.lastGood ?? null);
	readonly result = $derived.by(() => this.#run?.result ?? null);
	readonly project = $derived.by(() => this.result?.project ?? null);
	readonly now = $derived.by(() => (this.project ? nowOf(this.project) : 0));
	/** The plan itself says which day it is seen from. */
	readonly nowInPlan = $derived.by(
		() => this.#app.index?.project?.attrs.some((a) => a.keyword === 'now') ?? false,
	);
	readonly #scheduled = $derived.by(() => {
		const scenario = this.result && shownScenario(this.result);
		return this.result && scenario ? workItems(this.result, scenario) : [];
	});
	readonly items = $derived.by((): readonly WorkItem[] => {
		if (this.#moved.size === 0) return this.#scheduled;
		const version = this.#run?.workspaceVersion ?? 0;
		return this.#scheduled.map((i) => {
			const m = this.#moved.get(i.task);
			if (!m || m.version <= version) return i;
			const read = (this.#app.run?.indexVersion ?? 0) >= m.version;
			const percent = read ? this.#written(i.task) : m.percent;
			return percent === null ? i : withRecorded(i, percent, this.now);
		});
	});
	/** The `complete` the text gives a task; null without one, or when it is not a plain number. */
	#written(task: TaskId): number | null {
		const index = this.#app.index;
		const sym = index?.tasks.get(task);
		if (!index || !sym) return null;
		const chain = scenarioChain(
			this.result?.project ?? null,
			this.result && shownScenario(this.result),
		);
		const field = readField(index, sym, 'complete', false, null, chain);
		const n = field.kind === 'own' || field.kind === 'inherited' ? Number(field.text) : NaN;
		return Number.isFinite(n) ? n : null;
	}

	readonly people = $derived.by((): readonly WorkPerson[] => {
		if (!this.#app.index) return [];
		const order = resourceOrder(this.result);
		const open = placeholdersOf(this.#app.index);
		return assignable(this.#app.index).map((r, i) => ({
			...r,
			index: order.get(r.id) ?? i,
			placeholder: open.has(r.id),
		}));
	});
	readonly #byId = $derived.by(() => new Map(this.people.map((p) => [p.id, p])));
	personOf(id: string): WorkPerson {
		return this.#byId.get(id) ?? { id, name: id, index: 0 };
	}
	/** The login of the account the plan is opened with; asked for only where the plan has logins. */
	#login = $state<{ readonly account: string; readonly login: string } | null>(null);
	readonly #logins = $derived.by(() => (this.#app.index ? peopleByLogin(this.#app.index) : null));
	readonly #signedIn = $derived.by((): WorkPerson | null => {
		if (!this.#login || this.#login.account !== this.github?.account) return null;
		const id = this.#logins?.get(this.#login.login.toLowerCase());
		return id === undefined ? null : (this.#byId.get(id) ?? null);
	});
	/** Reads that login, when there is someone it could be. */
	async findMe(): Promise<void> {
		const account = this.github?.account;
		if (account === undefined || !this.#logins?.size || this.#login?.account === account) return;
		try {
			const { githubClient } = await import('../../lib/storage/github/github-shared');
			const c = await githubClient().store.get(account);
			if (c) this.#login = { account, login: c.login };
		} catch {
			// Nobody is proposed.
		}
	}
	/** Whose work it is: the one chosen, else the one signed in, or the only one there is. */
	readonly person = $derived.by((): WorkPerson | null => {
		const chosen = this.#chosen === null ? null : (this.#byId.get(this.#chosen) ?? null);
		return chosen ?? this.#signedIn ?? (this.people.length === 1 ? (this.people[0] ?? null) : null);
	});
	setPerson(id: string): void {
		this.#chosen = id;
		if (this.#plan !== '') writeWorkPerson(storage, this.#plan, id);
	}
	setSegment(segment: WorkSegment): void {
		this.#segment = segment;
		if (this.#plan !== '') writeWorkSegment(storage, this.#plan, segment);
	}

	readonly groups = $derived.by((): readonly WorkGroup[] => {
		if (this.segment === 'board') {
			const shown = this.kept ? this.items.filter((i) => this.kept?.has(i.task)) : this.items;
			return COLUMNS.map((id) => ({
				id,
				label: S.column[id],
				items: shown.filter((i) => i.column === id),
			}));
		}
		const wt = workingTimeFor(this.result, zones);
		if (!this.person || !wt) return [];
		const by = mine(this.items, this.person.id, this.now, wt);
		// A group with nothing in it asks nothing: My work leaves it out, the board keeps its columns.
		return MINE_GROUPS.filter((id) => by.get(id)?.length).map((id) => ({
			id,
			label: S.group[id],
			...(id === 'next' ? { hint: S.nextHint } : {}),
			late: id === 'late',
			items: by.get(id) ?? [],
		}));
	});

	isShut(group: string): boolean {
		const starts = group === 'done' || group === 'later';
		return this.#toggled.has(`${this.segment}:${group}`) !== starts;
	}
	toggle(group: string): void {
		const key = `${this.segment}:${group}`;
		if (!this.#toggled.delete(key)) this.#toggled.add(key);
	}

	/** A tap on a row: it opens in place and is the app's selected task; a tap on the open one shuts it. */
	press(task: TaskId): void {
		this.open = this.open === task ? null : task;
		this.recording = false;
		this.select(task);
	}
	select(task: TaskId): void {
		this.#app.selectTask(`task:${task}`);
	}

	/** Moves a card to a column. */
	async move(item: WorkItem, to: BoardColumn): Promise<boolean> {
		const percent = percentFor(to, item);
		if (percent === null || this.#app.readOnly) return false;
		// A press of the stepper that still waits goes first, or it would undo this move.
		this.flush(progressKey(item.task));
		// Started: the card stays open on its progress, so that the real number is one press away.
		if (to === 'doing' && this.open !== item.task) this.press(item.task);
		this.leaving = to === 'doing' ? null : item.task;
		const done = await this.record(item.task, percent);
		if (!done) this.leaving = null;
		return done;
	}
	async record(task: TaskId, percent: number, coalesceKey?: string): Promise<boolean> {
		const o = await this.#actor.run(
			{ type: 'progress', task, percent, exact: true },
			coalesceKey === undefined ? {} : { coalesceKey },
		);
		if (o.status !== 'applied') return false;
		// As the action wrote it: a whole number.
		this.#moved.set(task, { percent: Math.round(percent), version: o.version });
		return true;
	}
	flush(key: string): void {
		this.#actor.flush(key);
	}

	readonly #format = $derived.by(() => {
		const zone = this.project?.timezone ?? 'UTC';
		const o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
		const make = (extra: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
			try {
				return new Intl.DateTimeFormat(undefined, { ...o, ...extra, timeZone: zone });
			} catch {
				return new Intl.DateTimeFormat(undefined, { ...o, ...extra, timeZone: 'UTC' });
			}
		};
		const start = Date.parse(this.project?.start ?? '1970-01-01T00:00:00Z');
		const year = make({ year: 'numeric' });
		const short = make({});
		const yearOf = (at: Date): string =>
			year.formatToParts(at).find((p) => p.type === 'year')?.value ?? '';
		const thisYear = yearOf(new Date(start + this.now * 60_000));
		return (m: number): string => {
			const at = new Date(start + m * 60_000);
			return (yearOf(at) === thisYear ? short : year).format(at);
		};
	});
	/** A day in the plan's zone, with its year when it is not the status date's. */
	day(m: number, end = false): string {
		return this.#format(end ? m - 1 : m);
	}
}
