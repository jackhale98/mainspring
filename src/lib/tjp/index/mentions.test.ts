// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import { buildIndex, mentionPattern } from './index';
import { inline } from './testing';

describe('mentionPattern', () => {
	const hits = (kind: 'task' | 'resource', id: string, s: string) =>
		[...s.matchAll(mentionPattern(kind, id))].map((m) => m[0]);

	it('matches the full id, or ! or . with the local id, at word ends', () => {
		expect(hits('task', 'a.b', 'x a.b !b c.b ab.b bb b2 a.bc')).toEqual(['a.b', '!b', '.b', '.b']);
		expect(hits('resource', 'r', 'r rr !r x.r r1 (r)')).toEqual(['r', '!r', '.r', 'r']);
		// The author of a status note is a person, also when a task has the same id.
		expect(hits('task', 'bob', 'author bob')).toEqual([]);
		expect(hits('resource', 'bob', 'author bob')).toEqual(['bob']);
	});
});

describe('mentions', () => {
	it('finds ids in macro bodies, opaque statements and include bodies', () => {
		const text =
			'project p "P" 2026-01-05 +2m\nmacro dep [ depends !b ]\nresource r "R"\ntask a "A" {\n  task b "B"\n  booking r 2026-01-05 +1h\n}\ninclude "x.tji" { taskprefix a.b }\n';
		const idx = buildIndex(inline({ 'plan.tjp': text, 'x.tji': '' }).snapshot(), undefined, {
			cache: null,
		});
		const show = (kind: 'task' | 'resource', id: string) =>
			idx.mentions(kind, id).map((m) => [m.reason, text.slice(m.at.from, m.at.to)]);
		expect(show('task', 'a.b')).toEqual([
			['macro-body', '!b'],
			['opaque', 'a.b'],
		]);
		expect(show('resource', 'r')).toEqual([['opaque', 'r']]);
		// `taskprefix a.b` names a child of `a`, so it mentions `a` too (conservative).
		expect(show('task', 'a')).toEqual([['opaque', 'a']]);
		expect(show('task', 'x')).toEqual([]);
	});

	it('a status note names its author and nothing else; accounts and money name neither', () => {
		const text = `project p "P" 2026-01-05 +2m
account bob "Bob" { account a "A" { credits 2026-01-06 "bob a" 5 } }
account rev "Rev"
balance bob rev
flags a, bob
resource bob "Bob" { journalentry 2026-01-06 "bob a !a" { summary "bob" } }
resource ann "Ann"
task a "A" {
  chargeset bob 50%, rev 50%
  charge 5 onstart
  plan:chargeset bob
  journalentry 2026-01-06 "Ask bob about a, !a and x.a" {
    author ann
    alert red # bob
    flags a, bob
    summary "bob a !a"
    details -8<-
      author bob
      alert a
    ->8-
  }
  journalentry 2026-01-07 "by him" { author bob }
}
supplement task a { journalentry 2026-01-08 "a" }
taskreport a "a" { taskroot a }
`;
		const idx = buildIndex(inline({ 'plan.tjp': text }).snapshot(), undefined, { cache: null });
		const at = (kind: 'task' | 'resource', id: string) =>
			idx.mentions(kind, id).map((m) => text.slice(text.lastIndexOf('\n', m.at.from) + 1, m.at.to));
		expect(at('resource', 'bob')).toEqual(['  journalentry 2026-01-07 "by him" { author bob']);
		expect(at('resource', 'ann')).toEqual(['    author ann']);
		expect(at('task', 'bob')).toEqual([]);
		expect(new Set(at('task', 'a'))).toEqual(
			new Set(['taskreport a', 'taskreport a "a', 'taskreport a "a" { taskroot a']),
		);
	});

	it('a macro call behind a status note or money can name anything', () => {
		const before = [
			'journalentry 2026-01-06 "x"',
			'chargeset dev',
			'charge 5 onstart',
			'priority 5',
		];
		for (const [kind, id, written] of [
			['resource', 'bob', 'bob'],
			['task', 'b', '!b'],
		] as const) {
			for (const statement of before) {
				const text = `project p "P" 2026-01-05 +2m\nmacro m [ allocate \${1} ]\naccount dev "Dev"\nresource bob "Bob"\ntask b "B"\ntask a "A" {\n  ${statement}\n  \${m "${written}"}\n}\n`;
				const idx = buildIndex(inline({ 'plan.tjp': text }).snapshot(), undefined, { cache: null });
				const found = idx.mentions(kind, id).map((m) => text.slice(m.at.from, m.at.to));
				expect(found, statement).toContain(written);
			}
		}
		for (const top of ['account rev "Rev"', 'balance dev dev']) {
			const text = `project p "P" 2026-01-05 +2m\nmacro m [ supplement task \${1} { priority 5 } ]\naccount dev "Dev"\ntask b "B"\n${top}\n\${m "b"}\n`;
			const idx = buildIndex(inline({ 'plan.tjp': text }).snapshot(), undefined, { cache: null });
			expect(idx.mentions('task', 'b').length, top).toBeGreaterThan(0);
		}
	});
});
