// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Collects what the content security policy refused while a spec runs (phase-4.md 10.2, 13.2; T19),
 * for csp.spec.ts:
 *
 * - every `securitypolicyviolation` event of every page and frame of the context (an init script
 *   hands each to the test process through a binding, so none is lost to a reload or a new page);
 * - every console message of the pages and their workers that says the policy, or the headers that
 *   come with it, refused or ignored something (a worker's violations reach only its console: the
 *   engine worker, under the header form of the policy);
 * - every uncaught error a refused `eval` or WebAssembly compile throws.
 *
 * `step(name)` closes a step of the flow: what was seen since the previous step is counted under it.
 * A violation reported by a `Content-Security-Policy-Report-Only` policy (a probe of a stricter
 * policy) is kept apart, as `report`, and never fails a test.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, TestInfo } from '@playwright/test';

export interface CspEvent {
	/** `violation`: the event; `console` and `error`: what the browser said. */
	readonly kind: 'violation' | 'console' | 'error';
	/** `enforce`, or `report` for a report-only policy (never a failure). */
	readonly disposition: 'enforce' | 'report';
	readonly text: string;
}

export interface CspStep {
	readonly step: string;
	readonly violations: number;
	readonly reportOnly: number;
	readonly events: readonly CspEvent[];
}

/**
 * What browsers say when a policy refuses or ignores something: Chromium and WebKit ("Refused to …",
 * "… is ignored when delivered via … meta …"), Firefox ("Content-Security-Policy: …"), and a header
 * the browser could not read ("Error with Permissions-Policy header: Unrecognized feature").
 */
export const CSP_CONSOLE =
	/Content[- ]Security[- ]Policy|Refused to (?:load|execute|apply|connect|evaluate|create|frame|run|compile|send|display)|Permissions[- ]Policy|wasm-unsafe-eval|unsafe-eval/i;
const REPORT_ONLY = /\[Report Only\]|report-only|Content-Security-Policy-Report-Only/i;
/** An uncaught error the policy causes: a refused eval or WebAssembly compile. */
const CSP_ERROR = /EvalError|Content Security Policy|CompileError: .*(?:CSP|policy|eval)/i;

/** How a console message counts: refused by the policy, reported only, or not about it (null). */
export function consoleDisposition(text: string): CspEvent['disposition'] | null {
	if (!CSP_CONSOLE.test(text)) return null;
	return REPORT_ONLY.test(text) ? 'report' : 'enforce';
}

/** Whether an uncaught error is one the policy caused. */
export const isCspError = (text: string): boolean => CSP_ERROR.test(text);

interface Raw {
	disposition: string;
	directive: string;
	blocked: string;
	source: string;
	sample: string;
	page: string;
}

export class CspWatch {
	private readonly seen: CspEvent[] = [];
	private readonly steps: CspStep[] = [];
	private from = 0;

	/** Starts watching `context`: before its pages open. */
	async attach(context: BrowserContext): Promise<void> {
		await context.exposeBinding('__mainspringCspViolation', (_source, raw: Raw) => {
			const report = raw.disposition === 'report';
			this.seen.push({
				kind: 'violation',
				disposition: report ? 'report' : 'enforce',
				text: `${raw.directive} refused ${raw.blocked || '(inline)'} at ${raw.source} (${raw.page})${raw.sample ? `: ${raw.sample}` : ''}`,
			});
		});
		await context.addInitScript(() => {
			const send = (window as unknown as { __mainspringCspViolation?: (r: unknown) => void })
				.__mainspringCspViolation;
			document.addEventListener(
				'securitypolicyviolation',
				(e) =>
					send?.({
						disposition: e.disposition,
						directive: e.effectiveDirective,
						blocked: e.blockedURI,
						source: `${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`,
						sample: e.sample,
						page: location.pathname,
					}),
				true,
			);
		});
		context.on('console', (m) => {
			const text = m.text();
			const disposition = consoleDisposition(text);
			if (!disposition) return;
			const from = m.worker() ? 'worker' : 'page';
			this.seen.push({ kind: 'console', disposition, text: `${from} ${m.type()}: ${text}` });
		});
		context.on('weberror', (e) => {
			const text = String(e.error());
			if (isCspError(text)) this.seen.push({ kind: 'error', disposition: 'enforce', text });
		});
	}

	/** Closes the step `name`: what was seen since the previous step is counted under it. */
	step(name: string): CspStep {
		const events = this.seen.slice(this.from);
		this.from = this.seen.length;
		const s: CspStep = {
			step: name,
			violations: events.filter((e) => e.disposition === 'enforce').length,
			reportOnly: events.filter((e) => e.disposition === 'report').length,
			events,
		};
		this.steps.push(s);
		return s;
	}

	/** Everything the enforced policy refused, in every step and after the last one. */
	refused(): CspEvent[] {
		return this.seen.filter((e) => e.disposition === 'enforce');
	}

	/**
	 * Writes the steps to `test-results/csp/<project>--<title>.json`, for the gate evidence (the
	 * counts per flow, project and delivery). What came after the last step is a step of its own.
	 */
	write(info: TestInfo, delivery: string): void {
		if (this.from < this.seen.length) this.step('(after the last step)');
		const dir = path.join(process.cwd(), 'test-results', 'csp');
		fs.mkdirSync(dir, { recursive: true });
		const slug = `${info.project.name}--${delivery}--${info.title}`
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '');
		const record = {
			project: info.project.name,
			delivery,
			test: info.title,
			status: info.status,
			steps: this.steps.map((s) => ({ ...s, events: s.events.map((e) => e.text) })),
		};
		fs.writeFileSync(path.join(dir, `${slug}.json`), `${JSON.stringify(record, null, 2)}\n`);
	}
}
