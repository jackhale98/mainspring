// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The worker that makes TaskJuggler's own reports (reports-protocol.ts; ADR-0031). It is a second
 * engine, started when the Reports view opens and ended with it, so that a long report never holds up
 * the plan's schedule and the kept project is freed with its worker.
 *
 * A report cannot be interrupted: Ruby runs it in one go. Cancelling is `dispose()` and a new client.
 * There is no queue either: the worker answers in the order it was asked, and any failure of the
 * worker itself (a crash, no sign of life for `timeoutMs`, a boot that stalls) fails every open
 * request and leaves the client `ended`; the view then makes a new one when it needs to.
 *
 * Requests reject with `EngineRequestError`, as the main client's `syntax()` does.
 */
import { EngineRequestError } from './client';
import { Deadline } from './deadline';
import type { EngineError, FromWorker } from './protocol';
import { DISPOSED_ERROR } from './queue';
import type { ReportMade, ReportRequest, ReportsOpened, ReportsRequest } from './reports-protocol';
import {
	createDefaultWorker,
	describeThrown,
	describeWorkerError,
	listen,
	send,
	type WorkerFactory,
	type WorkerLike,
} from './transport';

export interface ReportsClient {
	/** True once the worker is gone: every later request rejects. */
	readonly ended: boolean;
	/** Schedules a plan and lists its reports; the plan stays open for `make`. */
	open(request: ReportsRequest): Promise<ReportsOpened>;
	make(request: ReportRequest): Promise<ReportMade>;
	/** Ends the worker; open requests reject with `DISPOSED_ERROR` (queue.ts). */
	dispose(): void;
}

export interface ReportsClientOptions {
	/** Default 60 s without any message, as the main client's. */
	timeoutMs?: number;
	/** Default 180 s for the worker to start. */
	bootTimeoutMs?: number;
	/** For unit tests. */
	transport?: WorkerFactory;
}

interface Open {
	resolve: (result: ReportsOpened & ReportMade) => void;
	reject: (reason: EngineRequestError) => void;
}

export function createReportsClient(opts: ReportsClientOptions = {}): ReportsClient {
	const waiting = new Map<number, Open>();
	let worker: WorkerLike | null = null;
	let gone: EngineError | null = null;
	let booting = true;
	let nextId = 1;

	const boot = new Deadline(opts.bootTimeoutMs ?? 180_000, () =>
		end({ kind: 'boot', message: `The reports worker did not start within ${boot.ms} ms.` }),
	);
	const reply = new Deadline(opts.timeoutMs ?? 60_000, () =>
		end({ kind: 'timeout', message: `The reports worker did not reply within ${reply.ms} ms.` }),
	);

	function end(error: EngineError): void {
		if (gone) return;
		gone = error;
		boot.stop();
		reply.stop();
		worker?.terminate();
		worker = null;
		const open = [...waiting.values()];
		waiting.clear();
		for (const { reject } of open) reject(new EngineRequestError(error));
	}

	/** Any message is a sign of life; the countdown runs only while a reply is owed. */
	function alive(): void {
		if (gone) return;
		if (booting || waiting.size === 0) reply.stop();
		else reply.start();
	}

	function onMessage(message: FromWorker | null): void {
		if (gone) return;
		if (message?.type === 'ready') {
			booting = false;
			boot.stop();
		} else if (message?.type === 'reports' || message?.type === 'report') {
			waiting.get(message.id)?.resolve(message.result as ReportsOpened & ReportMade);
			waiting.delete(message.id);
		} else if (message?.type === 'failed') {
			const { id, error } = message;
			// A failure that names no request, or that broke the engine, is the worker's end.
			if (id === undefined || error.kind === 'crash' || error.kind === 'boot') return end(error);
			waiting.get(id)?.reject(new EngineRequestError(error));
			waiting.delete(id);
		}
		alive();
	}

	function ask(type: 'reports' | 'report', request: ReportsRequest | ReportRequest) {
		if (gone) return Promise.reject(new EngineRequestError(gone));
		const id = nextId++;
		return new Promise<ReportsOpened & ReportMade>((resolve, reject) => {
			waiting.set(id, { resolve, reject });
			const message = { type, id, request } as Parameters<typeof send>[1];
			if (send(worker, message)) return alive();
			waiting.delete(id);
			const text = 'The request could not be sent to the reports worker.';
			reject(new EngineRequestError({ kind: 'invalid-request', message: text }));
		});
	}

	try {
		worker = (opts.transport ?? (() => createDefaultWorker(undefined)))();
		listen(worker, onMessage, (event) => {
			const { reason, ...detail } = describeWorkerError(event);
			end({ kind: booting ? 'boot' : 'crash', message: `The reports worker ${reason}.`, ...detail });
		});
		boot.start();
	} catch (error) {
		end({ kind: 'boot', message: 'The reports worker could not be created.', ...describeThrown(error) });
	}

	return {
		get ended() {
			return gone !== null;
		},
		open: (request) => ask('reports', request),
		make: (request) => ask('report', request),
		dispose: () => end(DISPOSED_ERROR),
	};
}
