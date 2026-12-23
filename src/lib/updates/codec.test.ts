// SPDX-License-Identifier: GPL-2.0-or-later
// The links of ADR-0024: what goes in comes out, for any text and numbers; a cut or changed link is never
// read; made-up bytes end in an answer, in bounded time and memory; and a link is found in a mail.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checksum, refOf, toBase64Url, Writer } from './bytes';
import {
	decodeAsk,
	decodeReply,
	encodeAsk,
	encodeReply,
	linkOf,
	MAX_NAME,
	MAX_NOTE,
	readAsk,
	readReply,
} from './codec';
import { STATUSES, UNITS, type Answer, type Ask, type AskTask, type Reply } from './types';

const word = fc.nat(0xffffffff);
const text = (max: number) =>
	fc
		.string({ unit: 'grapheme', maxLength: max })
		.map((s) => [...s.replaceAll('\u0000', '')].slice(0, max).join(''));
const amount = fc.option(
	fc.record({
		amount: fc.nat(100_000).map((n) => n / 100),
		unit: fc.constantFrom(...UNITS),
	}),
	{ nil: null },
);
const percent = fc.option(fc.nat(100), { nil: null });
const day = fc.integer({ min: 15_000, max: 30_000 });
const task: fc.Arbitrary<AskTask> = fc
	.record({
		ref: word,
		name: text(40),
		group: text(20),
		start: day,
		length: fc.nat(400),
		complete: percent,
		expected: percent,
		effort: amount,
		milestone: fc.boolean(),
	})
	.map(({ length, ...t }) => ({ ...t, end: t.start + length }));
const ask: fc.Arbitrary<Ask> = fc.record({
	round: word,
	person: word,
	day,
	planName: text(40),
	personName: text(40),
	replyTo: text(40),
	tasks: fc.uniqueArray(task, { maxLength: 12, selector: (t) => t.ref }),
});
const answer: fc.Arbitrary<Answer> = fc.record({
	ref: word,
	was: percent,
	complete: percent,
	left: amount,
	end: fc.option(day, { nil: null }),
	status: fc.constantFrom(...STATUSES),
	note: text(60),
	days: fc
		.tuple(day, fc.array(fc.tuple(fc.integer({ min: 1, max: 50 }), fc.nat(30)), { maxLength: 4 }))
		.map(([first, steps]) => {
			let at = first;
			return steps.map(([gap, n]) => {
				const from = at + gap;
				at = from + n;
				return [from, at] as const;
			});
		}),
});
const reply: fc.Arbitrary<Reply> = fc.record({
	round: word,
	person: word,
	at: fc.integer({ min: 25_000_000, max: 40_000_000 }),
	answers: fc.uniqueArray(answer, { maxLength: 12, selector: (a) => a.ref }),
	note: text(60),
});

const ASK: Ask = {
	round: 7,
	person: refOf('ana'),
	day: 20_528,
	planName: 'Small plan',
	personName: 'Ana',
	replyTo: 'lead@example.org',
	tasks: ['Interviews', 'Survey', 'API'].map((name, i) => ({
		ref: refOf(name),
		name,
		group: 'Discovery',
		start: 20_514 + i,
		end: 20_520 + i,
		complete: i === 0 ? null : 40,
		expected: 80,
		effort: { amount: 5, unit: 'd' },
		milestone: false,
	})),
};
const REPLY: Reply = {
	round: 7,
	person: refOf('ana'),
	at: 29_560_000,
	note: 'Away on Friday',
	answers: ASK.tasks.map((t) => ({
		ref: t.ref,
		was: t.complete,
		complete: 60,
		left: { amount: 1.5, unit: 'd' },
		end: null,
		status: 'at-risk',
		note: 'Two answers are missing',
		days: [[20_520, 20_522]],
	})),
};
const PAGE = 'https://example.org/app/';

describe('the links', () => {
	it('come back as they were made', async () => {
		await fc.assert(
			fc.asyncProperty(ask, async (a) => {
				expect(await decodeAsk(await encodeAsk(a))).toEqual({ ok: true, value: a });
			}),
			{ numRuns: 200 },
		);
		await fc.assert(
			fc.asyncProperty(reply, async (r) => {
				expect(await decodeReply(await encodeReply(r))).toEqual({ ok: true, value: r });
			}),
			{ numRuns: 200 },
		);
	});

	it('are short: ten answers without notes', async () => {
		const [one] = REPLY.answers;
		if (!one) return;
		const answers = Array.from({ length: 10 }, (_, i) => ({
			...one,
			ref: refOf(`t${i}`),
			note: '',
			days: [],
		}));
		expect((await encodeReply({ ...REPLY, note: '', answers })).length).toBeLessThan(200);
	});

	it('cut long texts, and never in the middle of a character', async () => {
		const long = '👩'.repeat(MAX_NOTE + 5);
		const r = await decodeReply(await encodeReply({ ...REPLY, note: long, answers: [] }));
		expect(r.ok && [...r.value.note]).toHaveLength(MAX_NOTE);
		const a = await decodeAsk(await encodeAsk({ ...ASK, planName: long }));
		expect(a.ok && [...a.value.planName]).toHaveLength(MAX_NAME);
		// A NUL would shift every text after it.
		const nul = await decodeAsk(await encodeAsk({ ...ASK, planName: 'a\u0000b' }));
		expect(nul.ok && [nul.value.planName, nul.value.tasks[0]?.name]).toEqual(['ab', 'Interviews']);
	});

	it('are not read when they were cut or changed, and say when it is the other kind or a newer one', async () => {
		const s = await encodeReply(REPLY);
		for (let n = 0; n < s.length; n++)
			expect(await decodeReply(s.slice(0, n)), String(n)).toEqual({
				ok: false,
				problem: 'damaged',
			});
		for (let i = 2; i < s.length; i += 7) {
			const other = s[i] === 'A' ? 'B' : 'A';
			const r = await decodeReply(s.slice(0, i) + other + s.slice(i + 1));
			// The last character can hold bits nobody reads.
			if (r.ok) expect(r.value).toEqual(REPLY);
			else expect(r.problem).toBe('damaged');
		}
		expect(await decodeAsk(s)).toEqual({ ok: false, problem: 'other-kind' });
		const newer = toBase64Url(new Writer().byte(0x22).word(0).word(0).done());
		expect(await decodeReply(newer)).toEqual({ ok: false, problem: 'newer' });
	});

	it('are not read with days out of order, over each other or without an end, or with a task twice', async () => {
		const one: Answer = {
			ref: 1,
			was: null,
			complete: null,
			left: null,
			end: null,
			status: 'on-track',
			note: '',
			days: [],
		};
		const at = 20_528 * 1440;
		const read = async (...answers: readonly Answer[]) => {
			const text = await encodeReply({ round: 1, person: 2, at, note: '', answers });
			const r = await decodeReply(text);
			return r.ok || r.problem;
		};
		const days = (...d: Answer['days']) => read({ ...one, days: d });
		expect(await days([20_500, 20_510], [20_512, 20_520])).toBe(true);
		expect(await days([20_512, 20_520], [20_500, 20_510])).toBe('damaged');
		expect(await days([20_500, 20_510], [20_510, 20_520])).toBe('damaged');
		expect(await days([20_500, 90_000])).toBe('damaged');
		expect(await days([20_000, 20_300], [20_302, 20_500])).toBe('damaged');
		expect(await read(one, { ...one, ref: 2 })).toBe(true);
		expect(await read(one, one)).toBe('damaged');
	});

	it('end in an answer for any bytes under a right checksum, and unpack no bomb', async () => {
		const sealed = (kind: number, body: Uint8Array) =>
			toBase64Url(
				new Writer()
					.byte(0x10 | kind)
					.word(checksum(body))
					.bytes(body)
					.done(),
			);
		await fc.assert(
			fc.asyncProperty(fc.uint8Array({ maxLength: 120 }), async (b) => {
				for (const r of [await decodeAsk(sealed(1, b)), await decodeReply(sealed(2, b))])
					if (!r.ok) expect(r.problem).toBe('damaged');
			}),
			{ numRuns: 500 },
		);
		const zeros = new Blob([new Uint8Array(8_000_000)]).stream();
		const small = new Uint8Array(
			await new Response(zeros.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer(),
		);
		expect(small.length).toBeLessThan(10_000);
		// Round, person, day and no tasks; then the packed texts.
		const head = new Writer().word(1).word(1).count(20_000).count(0).byte(1);
		expect(await decodeAsk(sealed(1, head.bytes(small).done()))).toMatchObject({
			problem: 'damaged',
		});
	});
});

describe('finding a link', () => {
	it('takes an address, the text alone, and a mail that broke and quoted it', async () => {
		const s = await encodeReply(REPLY);
		const link = linkOf('reply', PAGE, s);
		const read = { ok: true, value: REPLY };
		expect(await readReply(link)).toEqual(read);
		expect(await readReply(`  ${s}\n`)).toEqual(read);
		expect(await readReply(`Hi,\r\nmy update: <${link}>\r\nSent from my phone`)).toEqual(read);
		const broken = (link.match(/.{1,60}/g) ?? []).join('\r\n');
		expect(await readReply(`Hello\r\n${broken}\r\nBye`)).toEqual(read);
		expect(await readReply(`> Hello\n> ${broken.replaceAll('\r\n', '\n> ')}\n> Bye`)).toEqual(read);
	});

	it('says what is wrong with anything else', async () => {
		const mine = linkOf('ask', PAGE, await encodeAsk(ASK));
		expect(await readReply(mine)).toEqual({ ok: false, problem: 'other-kind' });
		expect((await readAsk(mine)).ok).toBe(true);
		expect(await readReply('Thanks, all good')).toEqual({ ok: false, problem: 'none' });
		expect(await readReply('')).toEqual({ ok: false, problem: 'none' });
		const cut = linkOf('reply', PAGE, (await encodeReply(REPLY)).slice(0, 40));
		expect(await readReply(cut)).toEqual({ ok: false, problem: 'damaged' });
		expect(await readReply(`${PAGE}#reply=`)).toEqual({ ok: false, problem: 'damaged' });
	});

	it('takes no ordinary text for a link of a later version', async () => {
		for (const s of [
			'Interviews are done',
			'Progress: all fine',
			'everything is on track',
			'zzzzzzzzzz',
		])
			expect(await readReply(s)).toEqual({ ok: false, problem: 'none' });
		const start = performance.now();
		expect(await readReply(' '.repeat(90_000) + 'x')).toMatchObject({ ok: false });
		expect(performance.now() - start).toBeLessThan(500);
	});

	it('takes the first of several: a mail has the older ones quoted below', async () => {
		const older = linkOf('reply', PAGE, await encodeReply({ ...REPLY, at: REPLY.at - 5 }));
		const newer = linkOf('reply', PAGE, await encodeReply(REPLY));
		const r = await readReply(`${newer}\n\n> ${older}`);
		expect(r.ok && r.value.at).toBe(REPLY.at);
	});
});
