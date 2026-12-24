// SPDX-License-Identifier: GPL-2.0-or-later
/** The lower half of the landing page's copy: features, phone, FAQ, credit, close, footer. */
import type { FeatureCopy } from './landing-copy';

/** One FAQ entry; `link` is a page of the site that says more (`path` is under the base path). */
interface FaqItem {
	q: string;
	a: string;
	link?: { label: string; path: string };
}

export const more = {
	features: {
		id: 'features',
		eyebrow: 'What you get',
		before: 'What works ',
		accent: 'today',
		after: '.',
		lead: 'Everything in this first list is in the app now.',
		comingTitle: 'On the way',
		comingLead: 'These are planned, and not in the app yet.',
		comingTag: 'Coming',
	},
	available: [
		{
			icon: 'move',
			title: 'Visual editing',
			body: 'Drag bars, draw links, move rows and assign people. A board shows what is not started, in progress and done. Every change is written back as a small text edit, with undo.',
		},
		{
			icon: 'cpu',
			title: 'A scheduling engine you can trust',
			body: 'TaskJuggler 3.8.4 runs in your browser. On our golden test plans, its results are identical to the native tool.',
		},
		{
			icon: 'grid',
			title: 'Workload and people',
			body: 'A heatmap of who is busy and who is free, by day, week or month. Drag work to someone else, and mark leave on a calendar.',
		},
		{
			icon: 'pulse',
			title: 'Plan health checks',
			body: 'Points out tasks with nothing before or after them, fixed dates, long gaps and work that waits for a person.',
		},
		{
			icon: 'code',
			title: 'An editor that helps',
			body: 'Live scheduling as you type, inline errors and completion, with the chart beside it. The keyword docs are generated from TaskJuggler itself.',
		},
		{
			icon: 'folder',
			title: 'Folders and GitHub',
			body: 'Keep a plan in this browser, in a folder (Chrome or Edge on a computer) or in a GitHub repository. Changes from elsewhere are merged, and you decide any conflict.',
		},
		{
			icon: 'download',
			title: 'Works offline',
			body: 'After one visit, the app opens and schedules without a connection. You can install it on a computer or a phone.',
		},
		{
			icon: 'contrast',
			title: 'Light, dark and every screen',
			body: 'It follows your system’s light or dark setting. Phone, tablet and desktop layouts show the same plan.',
		},
		{
			icon: 'unlock',
			title: 'Free and open source',
			body: 'No account is needed, and no server of ours holds your plan. Mainspring is open source under GPL-2.0-or-later.',
		},
		{
			icon: 'layers',
			title: 'Scenarios and baselines',
			body: 'Try a what-if beside the plan, and see how far the dates have moved from the ones you agreed on.',
		},
		{
			icon: 'clock',
			title: 'Status and costs',
			body: 'Record progress and work, say what is at risk, and keep the past as it was planned. Set rates and fixed costs, and see them against a budget.',
		},
		{
			icon: 'check',
			title: 'Small tasks as issues',
			body: 'Keep small jobs as issues in your GitHub repository, and add one to the plan when it grows.',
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
	phone: {
		eyebrow: 'On every screen',
		before: 'The same plan, ',
		accent: 'in your pocket',
		after: '.',
		lead: 'On a desktop, the text and the chart sit side by side. On a phone, a tab bar switches between the plan, the Gantt, the work, the people and the text. The layouts for phone, tablet and desktop are built together.',
		points: [
			'Touch targets are at least 44 pixels on phones and tablets.',
			'Light and dark follow your system.',
			'The same scheduler runs on every screen.',
		],
		mockLabel:
			'Mainspring on a phone. A Gantt chart of five tasks, with the Build task open in a card that shows 30 percent complete, and a tab bar for Plan, Gantt, Work, People and Text.',
		mock: {
			plan: 'plan.tjp',
			chips: ['Week', 'Today', 'Critical path'],
			task: 'Build',
			critical: 'Critical',
			complete: 'complete',
			detail: 'Effort 10d · Ana, Ben',
			tabs: ['Plan', 'Gantt', 'Work', 'People', 'Text'],
			activeTab: 1,
		},
	},
	faq: {
		id: 'faq',
		eyebrow: 'FAQ',
		before: 'Questions, ',
		accent: 'answered',
		after: '.',
		items: [
			{
				q: 'Do I need to know TaskJuggler?',
				a: 'No. You drag on the chart and fill in fields, and Mainspring writes the file. A few advanced parts, such as macros, can only be edited as text, and the editor’s completion, inline errors and keyword docs help you there.',
			},
			{
				q: 'Where do my plans live?',
				a: 'In this browser, by default. Mainspring keeps each plan you open in your browser, so it is still there after a reload. You can also save a plan to a folder on your computer, in Chrome or Edge, or commit it to a GitHub repository. Browsers can clear their storage, so keep a copy in a folder or on GitHub, or export your files.',
				link: {
					label: 'Read more about where your plans live',
					path: 'help/where-your-plans-live/',
				},
			},
			{
				q: 'Is it free?',
				a: 'Yes. Mainspring is open source under GPL-2.0-or-later. There is no sign-up, and no server holds your plan.',
			},
			{
				q: 'Can I use my existing TaskJuggler files?',
				a: 'Yes. Mainspring runs TaskJuggler 3.8.4 itself, and a plan is an ordinary .tjp file. Open your .tjp and .tji files, or a whole folder, from the plan menu. In Chrome and Edge on a computer you can open the folder itself and save back into it.',
			},
			{
				q: 'Can I import from Microsoft Project?',
				a: 'Yes. In Project, save the plan as XML. Then choose “Import from Microsoft Project” in the plan menu. Before the plan opens, Mainspring lists what was left out and which dates differ.',
			},
		] as FaqItem[],
	},
	builtOn: {
		id: 'taskjuggler',
		eyebrow: 'Built on TaskJuggler',
		before: 'Built on ',
		accent: 'TaskJuggler',
		after: '.',
		lead: 'Mainspring does not reimplement scheduling. It runs TaskJuggler 3.8.4, the open-source project scheduler, unmodified, inside a Web Worker in your browser. TaskJuggler is the work of its authors and contributors. Learn more at ',
		creditLink: 'taskjuggler.org',
		gpl: 'TaskJuggler is free software under the GNU GPL, version 2. Mainspring ships it unmodified, with its notices. Mainspring itself is licensed GPL-2.0-or-later. It is an independent project, not an official TaskJuggler release.',
		plateTitle: 'The movement',
		plateLabel: 'Specification of the Mainspring engine',
		plate: [
			['Scheduler', 'TaskJuggler 3.8.4'],
			['Runs on', 'ruby.wasm, in a Web Worker'],
			['Source of truth', '.tjp and .tji text'],
			['Server for your plan', 'None'],
			['Licence', 'GPL-2.0-or-later'],
		] as ReadonlyArray<readonly [string, string]>,
	},
	closing: {
		before: 'Try a plan ',
		accent: 'in your browser',
		after: '.',
		lead: 'The app opens with a sample plan. Drag a bar or edit the text, and watch the dates change. No account and nothing to install.',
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
