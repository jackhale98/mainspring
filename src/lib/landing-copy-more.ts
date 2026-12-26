// SPDX-License-Identifier: GPL-2.0-or-later
/** The lower half of the landing page's copy: features, FAQ, credit, close, footer. */
import type { FeatureCopy } from './landing-copy';

/**
 * One FAQ entry; `id` makes it a place to link to, and `link` is a page of the site that says more
 * (`path` is under the base path).
 */
interface FaqItem {
	id?: string;
	q: string;
	a: string;
	link?: { label: string; path: string };
}

export const more = {
	features: {
		id: 'features',
		eyebrow: 'Also in the app',
		before: 'More that works ',
		accent: 'today',
		after: '.',
		comingTitle: 'On the way',
		comingLead: 'These are planned, and not in the app yet.',
		comingTag: 'Coming',
	},
	available: [
		{
			icon: 'grid',
			title: 'Workload and people',
			body: 'A heatmap of who is busy and who is free, by day, week or month. Drag work to someone else, and mark leave on a calendar.',
		},
		{
			icon: 'layers',
			title: 'Scenarios and baselines',
			body: 'Try a what-if beside the plan, and see how far the dates have moved from the ones you agreed on.',
		},
		{
			icon: 'pulse',
			title: 'Plan health checks',
			body: 'Points out tasks with nothing before or after them, fixed dates, long gaps and work that waits for a person.',
		},
		{
			icon: 'folder',
			title: 'Folders and GitHub',
			body: 'Keep a plan in this browser, in a folder (Chrome or Edge) or in a GitHub repository. Changes from elsewhere are merged, and you decide any conflict.',
		},
		{
			icon: 'check',
			title: 'Small tasks as issues',
			body: 'Keep small jobs as issues in your GitHub repository, and add one to the plan when it grows.',
		},
		{
			icon: 'download',
			title: 'Works offline',
			body: 'After one visit, the app opens and schedules without a connection. Install it on a computer or a phone.',
		},
	] satisfies FeatureCopy[],
	coming: [
		{
			icon: 'git-branch',
			title: 'Schedule diff',
			body: 'See how a change on another branch moves the dates before you merge it.',
		},
		{
			icon: 'folder',
			title: 'OneDrive and Dropbox',
			body: 'Open a plan from your OneDrive or Dropbox and save it there, with changes from others merged.',
		},
	] satisfies FeatureCopy[],
	faq: {
		id: 'faq',
		eyebrow: 'FAQ',
		before: 'Questions, ',
		accent: 'answered',
		after: '.',
		items: [
			{
				q: 'Do I need to know TaskJuggler?',
				a: 'No. You drag on the chart and fill in fields, and Mainspring writes the file. A few advanced parts, such as macros, can only be edited as text, and the editor helps you there.',
			},
			{
				id: 'import',
				q: 'Can I bring in the plan I have?',
				a: 'Yes. In Microsoft Project, save the plan as XML and choose “Import from Microsoft Project” in the plan menu. Before the plan opens, Mainspring lists what was left out and which dates differ. TaskJuggler files (.tjp and .tji) open as they are, one by one or as a folder.',
			},
			{
				q: 'Where do my plans live?',
				a: 'In this browser, by default. You can also save a plan to a folder on your computer, in Chrome or Edge, or commit it to a GitHub repository. Browsers can clear their storage, so keep a copy in one of those, or export your files.',
				link: {
					label: 'Read more about where your plans live',
					path: 'help/where-your-plans-live/',
				},
			},
			{
				q: 'What do I give people who don’t use it?',
				a: 'A report: status, task list, Gantt chart, milestones, who does what or costs. Print it, save it as a PDF, or send it as a web page. A calendar file puts the milestones in Outlook, Google Calendar or Apple Calendar.',
			},
			{
				q: 'Is it free?',
				a: 'Yes. Mainspring is open source under GPL-2.0-or-later. There is no sign-up, and no server of ours holds your plan.',
			},
		] as FaqItem[],
	},
	builtOn: {
		id: 'taskjuggler',
		eyebrow: 'Built on TaskJuggler',
		before: 'Built on ',
		accent: 'TaskJuggler',
		after: '.',
		lead: 'Mainspring does not reimplement scheduling. It runs TaskJuggler, a mature open-source scheduler, unmodified, in your browser. On our test plans, the results are identical to its own command-line tool. TaskJuggler is the work of its authors and contributors. Learn more at ',
		creditLink: 'taskjuggler.org',
		gpl: 'Mainspring ships TaskJuggler with its notices, and is itself licensed GPL-2.0-or-later. It is an independent project, not an official TaskJuggler release.',
		plateTitle: 'The movement',
		plateLabel: 'Specification of the Mainspring engine',
		plate: [
			['Scheduler', 'TaskJuggler 3.8.4'],
			['Runs on', 'ruby.wasm, in a Web Worker'],
			['Source of truth', '.tjp and .tji text'],
			['Server for your plan', 'None'],
		] as ReadonlyArray<readonly [string, string]>,
	},
	closing: {
		before: 'Try a plan ',
		accent: 'in your browser',
		after: '.',
		lead: 'The app opens with a sample plan. Drag a bar, and watch the dates change. No account and nothing to install.',
		openApp: 'Open the app',
		source: 'Read the source',
		note: 'Early preview: plans are kept in your browser. Save a copy to a folder or GitHub, or export it, before you clear your browser’s data.',
	},
	footer: {
		label: 'Site footer',
		legal:
			'Mainspring is free software under the GNU GPL, version 2 or (at your option) any later version. It includes TaskJuggler, free software under the GNU GPL, version 2. Mainspring is an independent project.',
		source: 'Source on GitHub',
		licence: 'Licence',
		taskjuggler: 'TaskJuggler',
		external: '(opens in a new tab)',
	},
} as const;
