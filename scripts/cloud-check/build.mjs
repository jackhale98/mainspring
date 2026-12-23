// SPDX-License-Identifier: GPL-2.0-or-later
// @ts-check
// Puts the OneDrive and Dropbox trial (checks.js) into a built site, with the public app ids of the build's
// environment. The Pages workflow runs it after the app's own checks: the page is no part of the app, no page
// links to it, and the service worker does not know it. Its policy is in index.html.
//
//   node scripts/cloud-check/build.mjs dist/cloud-check
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const to = process.argv[2];
if (!to) throw new Error('cloud-check: say where to put it');
/** An id, or nothing where the build has none. @param {string} name */
const id = (name) => {
	const v = (process.env[name] ?? '').trim();
	if (v !== '' && !/^[A-Za-z0-9-]{1,64}$/.test(v)) throw new Error(`cloud-check: ${name} is no id`);
	return v;
};
const config = {
	microsoft: id('PUBLIC_MICROSOFT_CLIENT_ID'),
	dropbox: id('PUBLIC_DROPBOX_APP_KEY'),
};
mkdirSync(to, { recursive: true });
for (const f of ['index.html', 'page.js', 'checks.js'])
	cpSync(path.join(import.meta.dirname, f), path.join(to, f));
writeFileSync(path.join(to, 'config.js'), `export const config = ${JSON.stringify(config)};\n`);
