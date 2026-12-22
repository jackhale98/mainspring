// SPDX-License-Identifier: GPL-2.0-or-later
// The links between the plan's text and issues (links.ts, url.ts).
import { describe, expect, it } from 'vitest';
import { setup } from '../tjp/edit/testing';
import { asIssue, asLogin, issueOf, logins, peopleByLogin, tasksByIssue } from './links';
import { issueUrl, parseIssueUrl } from './url';

const at = (n: number, repo = 'acme/app'): string => `https://github.com/${repo}/issues/${n}`;
const read = (
	tasks: string,
	header = 'extend task { reference Issue "Issue" reference Ref "Ref" }',
) =>
	setup(
		`project p "P" 2026-01-05 +6m {\n  ${header}\n  extend resource { text GitHub "GitHub" }\n}\n${tasks}`,
	).index;

describe('the links of tasks', () => {
	it('finds the tasks of each issue of the repository, whatever the attribute is called', () => {
		const index = read(
			`task a "A" { Issue "${at(12)}" { label "#12" } }\n` +
				`task b "B" { Ref "${at(12, 'Acme/App')}" }\n` +
				`task c "C" { Issue "${at(3, 'other/app')}" }\n` +
				`task d "D" { Issue "https://example.org/12" }\n` +
				`task e "E" { task f "F" { Issue "${at(7)}" } }\n`,
		);
		expect([...tasksByIssue(index, 'acme/app')]).toEqual([
			[12, ['a', 'b']],
			[7, ['e.f']],
		]);
		expect(issueOf(index, 'c')).toMatchObject({ repo: 'other/app', number: 3, attr: 'Issue' });
		expect(issueOf(index, 'd')).toBeNull();
	});

	it('takes the last of several, and none that is written with a macro', () => {
		const index = read(
			`macro url [${at(5)}]\n` +
				`task a "A" { Issue "${at(1)}" Issue "${at(2)}" }\n` +
				'task b "B" { Issue "${url}" }\n',
		);
		expect([...tasksByIssue(index, 'acme/app')]).toEqual([[2, ['a']]]);
	});

	it('reads the logins of people, without regard to case', () => {
		const index = read('resource ana "Ana" { GitHub "Ana-Dev" }\nresource bo "Bo"\n');
		expect([...logins(index)]).toEqual([['ana', 'Ana-Dev']]);
		expect(peopleByLogin(index).get('ana-dev')).toBe('ana');
	});
});

describe('what a person types', () => {
	it('reads an issue as its number or its address', () => {
		expect(asIssue('#12', 'acme/app')).toEqual({ repo: 'acme/app', number: 12 });
		expect(asIssue(' 12 ', 'acme/app')).toEqual({ repo: 'acme/app', number: 12 });
		expect(asIssue('12', null)).toBeNull();
		expect(asIssue(at(4, 'x/y'), 'acme/app')).toEqual({ repo: 'x/y', number: 4 });
		for (const bad of ['', '0', 'twelve', 'https://github.com/acme/app/pull/3'])
			expect(asIssue(bad, 'acme/app'), bad).toBeNull();
	});

	it('reads a login', () => {
		expect(asLogin(' @ana-dev ')).toBe('ana-dev');
		for (const bad of ['', '-a', 'a b', 'a"b', '${x}']) expect(asLogin(bad), bad).toBeNull();
	});

	it('writes an address that it reads', () => {
		expect(parseIssueUrl(issueUrl('acme/my.app', 9))).toEqual({ repo: 'acme/my.app', number: 9 });
		for (const bad of [
			'http://github.com/a/b/issues/1',
			'https://github.com.evil.org/a/b/issues/1',
			'https://github.com@evil.org/a/b/issues/1',
			'https://github.com/a/b/issues/1/x',
		])
			expect(parseIssueUrl(bad), bad).toBeNull();
	});
});
