// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * "Download both versions" (phase-4.md 8.3; T16): yours and theirs as one `.zip`, to keep a copy of
 * both sides before choosing. It reuses Export's pieces (storage/export-files.ts): the codec's bytes
 * for each file, `fflate`, the file name from the plan's name, and the delivery (the share sheet on a
 * phone, else a download). A folder `yours/` holds every file of the plan as it is now, a folder
 * `theirs/` every file of the other side as it was read; a file a side lacks is not in its folder.
 * Lazy with the conflict view; `fflate` is shared with Export's chunk.
 */
import { zipSync } from 'fflate';
import { deliverFile, browserEnv, type Delivery, type ImageEnv } from '../export/deliver';
import { exportFileName } from '../export/file-name';
import { encodePlanFile } from '../storage/codec';
import { conflictStrings } from '../strings-conflict';

export interface BothVersions {
	/** The plan's name, for the zip's file name. */
	readonly name: string;
	readonly ours: ReadonlyMap<string, string>;
	readonly theirs: ReadonlyMap<string, string>;
}

/** Bytes as a blob part (the codec's and fflate's arrays are on plain `ArrayBuffer`s). */
const part = (b: Uint8Array): BlobPart => b as Uint8Array<ArrayBuffer>;

/** The zip (module comment); `mtime` stamps its entries. */
export function bothVersionsFile(p: BothVersions, mtime: Date = new Date()): File {
	const entries: Record<string, Uint8Array> = {};
	const add = (folder: string, files: ReadonlyMap<string, string>): void => {
		for (const [path, text] of files) entries[`${folder}/${path}`] = encodePlanFile(text);
	};
	add(conflictStrings.download.mineFolder, p.ours);
	add(conflictStrings.download.theirsFolder, p.theirs);
	return new File([part(zipSync(entries, { mtime }))], exportFileName(p.name, 'both-versions.zip'), {
		type: 'application/zip',
	});
}

/** Makes the zip and delivers it; the file's name and how it was delivered. */
export async function downloadBothVersions(
	p: BothVersions,
	o: { readonly phone: boolean; readonly env?: ImageEnv; readonly mtime?: Date },
): Promise<{ readonly delivery: Delivery; readonly name: string }> {
	const file = bothVersionsFile(p, o.mtime);
	const delivery = await deliverFile(file, file.name, { phone: o.phone }, o.env ?? browserEnv());
	return { delivery, name: file.name };
}
