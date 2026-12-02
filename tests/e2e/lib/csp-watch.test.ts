// SPDX-License-Identifier: GPL-2.0-or-later
// The CSP watcher's reading of what browsers say (lib/csp-watch.ts; T19): the messages are the ones
// Chromium 156, WebKit 27.2 and Firefox 157 printed in T19's probes, so a refusal is never missed for
// its wording, and a report-only policy's reports never fail a test.
import { describe, expect, it } from 'vitest';
import { consoleDisposition, isCspError } from './csp-watch';

describe('consoleDisposition', () => {
	it.each([
		// Chromium
		"Executing inline script violates the following Content Security Policy directive 'script-src 'self''. Either the 'unsafe-inline' keyword, a hash ('sha256-x'), or a nonce ('nonce-...') is required to enable inline execution. The action has been blocked.",
		"Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: script-src 'self' 'wasm-unsafe-eval'",
		"Refused to connect to 'https://example.org/' because it violates the following Content Security Policy directive: \"connect-src 'self'\".",
		"The Content Security Policy directive 'frame-ancestors' is ignored when delivered via a <meta> element.",
		"Error with Permissions-Policy header: Unrecognized feature: 'interest-cohort'.",
		// WebKit
		"Refused to evaluate a string as JavaScript because 'unsafe-eval' or 'trusted-types-eval' is not an allowed source of script in the following Content Security Policy directive: \"script-src 'self'\".",
		"Refused to create a WebAssembly object because 'unsafe-eval' or 'wasm-unsafe-eval' is not an allowed source of script in the following Content Security Policy directive: \"script-src 'self'\".",
		'Refused to load https://example.org/a.png because it does not appear in the img-src directive of the Content Security Policy.',
		// Firefox
		"Content-Security-Policy: The page’s settings blocked an inline script (script-src-elem) from being executed because it violates the following directive: “script-src 'self'”",
	])('counts a refusal: %s', (text) => {
		expect(consoleDisposition(text)).toBe('enforce');
	});

	it.each([
		"Applying inline style violates the following Content Security Policy directive 'style-src 'self''. Either the 'unsafe-inline' keyword, a hash ('sha256-x'), or a nonce ('nonce-...') is required to enable inline execution. The policy is report-only, so the violation has been logged but no further action has been taken.",
		"[Report Only] Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive of the Content Security Policy.",
		"The Content Security Policy 'style-src 'self'' was delivered in report-only mode, but does not specify a 'report-to'; the policy will have no effect.",
	])('keeps a report-only message apart: %s', (text) => {
		expect(consoleDisposition(text)).toBe('report');
	});

	it.each([
		'[engine] boot {"totalMs":1441.6}',
		'Service Worker registration blocked by Playwright',
		'Download the Svelte devtools',
	])('ignores what is not about the policy: %s', (text) => {
		expect(consoleDisposition(text)).toBeNull();
	});
});

describe('isCspError', () => {
	it.each([
		'EvalError: call to Function() blocked by CSP',
		"EvalError: Refused to evaluate a string as JavaScript because 'unsafe-eval' is not an allowed source",
		"CompileError: WebAssembly.compile(): Compiling or instantiating WebAssembly module violates the following Content Security policy directive because 'unsafe-eval' is not an allowed source of script",
		'CompileError: call to WebAssembly.compile() blocked by CSP',
	])('counts %s', (text) => {
		expect(isCspError(text)).toBe(true);
	});

	it('ignores other errors', () => {
		expect(isCspError('TypeError: x is not a function')).toBe(false);
		expect(isCspError('CompileError: WebAssembly.Module(): expected magic word')).toBe(false);
	});
});
