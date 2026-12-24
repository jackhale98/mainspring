// SPDX-License-Identifier: GPL-2.0-or-later
// What the freeze screens read of the open app, with a plain object in its place.
import { describe, expect, it } from 'vitest';
import { createWorkspace } from '../workspace/workspace';
import { buildIndex } from '../tjp/index';
import { basisOf, freezeHost, frozenDay, todayOf, wayHost, type FreezeApp } from './freeze-host';

const PLAN = 'project p "P" 2026-01-05 +1m {\n  timezone "Pacific/Auckland"\n}\ntask a "A"\n';

function app(run: Record<string, unknown> = {}, files: Record<string, string> = {}) {
	const ws = createWorkspace({ entry: 'plan.tjp', files: { 'plan.tjp': PLAN, ...files } });
	const index = buildIndex(ws.snapshot(), undefined, { cache: null });
	const state = {
		version: ws.snapshot().version,
		indexVersion: ws.snapshot().version,
		index,
		pending: false,
		status: 'ok',
		outdated: false,
		latest: null,
		lastGood: { result: {} },
		...run,
	};
	const fake = {
		run: state,
		workspace: ws,
		edits: null,
		ensureIndex: () => index,
		checkNow: () => Promise.resolve(null),
		scheduleOther: () => new Promise(() => undefined),
	} as unknown as FreezeApp;
	return { app: fake, ws };
}

describe('the freeze host', () => {
	it('gives a basis only for a schedule of this text without errors', () => {
		expect(basisOf(app().app)).toMatchObject({ result: {} });
		expect(basisOf(app({ pending: true }).app)).toBe('waiting');
		expect(basisOf(app({ version: -1 }).app)).toBe('waiting');
		expect(basisOf(app({ lastGood: null }).app)).toBe('waiting');
		expect(basisOf(app({ status: 'errors' }).app)).toBe('errors');
		expect(basisOf(app({ outdated: true }).app)).toBe('errors');
	});

	it('takes today from the plan’s zone, and a plan without recorded work as not frozen', () => {
		const at = Date.parse('2026-03-01T12:00:00Z') / 1000;
		expect(todayOf(app().app, at)).toBe('2026-03-02');
		expect(frozenDay(app().app)).toBeNull();
		expect(wayHost(app().app).stopped()).toBeNull();
	});

	it('makes the bookings file once, and sees a change of text only', () => {
		const t = app();
		const host = freezeHost(t.app);
		const before = t.ws.snapshot();
		expect(host.ensureFile('plan-bookings.tji')).toBe(true);
		expect(host.ensureFile('plan-bookings.tji')).toBe(true);
		expect(host.changedSince(before)).toBe(false);
	});

	it('takes another plan’s text for a change, though its versions count the same', () => {
		const [a, b] = [app(), app({}, { 'more.tji': 'task b "B"\n' })];
		const was = a.ws.snapshot();
		expect(b.ws.snapshot().version).toBe(was.version);
		expect(freezeHost(b.app).changedSince(was)).toBe(true);
		expect(wayHost(b.app).changedSince(was)).toBe(true);
		expect(freezeHost(a.app).changedSince(b.ws.snapshot())).toBe(true);
		expect(freezeHost({ ...a.app, workspace: null }).changedSince(was)).toBe(true);
	});

	it('makes no file in a plan that is read only here', () => {
		const t = app();
		expect(freezeHost({ ...t.app, readOnly: true }).ensureFile('plan-bookings.tji')).toBe(false);
		expect(t.ws.snapshot().files.size).toBe(1);
	});

	it('stops waiting for a run that is cancelled', async () => {
		const stop = new AbortController();
		const going = freezeHost(app().app).schedule({}, 'plan.tjp', stop.signal);
		stop.abort();
		await expect(going).resolves.toBeNull();
	});

	it('answers for an edit that could not be sent', async () => {
		await expect(freezeHost(app().app).dispatch({ type: 'unfreeze' }, 'x')).resolves.toEqual({
			status: 'cancelled',
		});
	});
});
