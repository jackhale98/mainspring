// SPDX-License-Identifier: GPL-2.0-or-later
/** The copy of plans in OneDrive and Dropbox (ADR-0028). Loaded with the panel and the cloud sheet. */
export const cloudStrings = {
	service: { onedrive: 'OneDrive', dropbox: 'Dropbox' },
	/** The location line of the Sync panel. */
	location: (service: string, folder: string) => `${service}, ${folder}`,
	/** The panel's "Saving" row. */
	saving: {
		auto: 'Automatically, a few seconds after each change',
		manual: 'When you press Save (Ctrl or Cmd+S)',
	},
	/** The undo step of text from the service. */
	undo: {
		merged: (service: string) => `Merged changes from ${service}`,
		took: (service: string) => `Took changes from ${service}`,
	},
} as const;
