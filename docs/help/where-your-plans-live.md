# Where your plans live

Mainspring keeps each plan in one of three places: this browser, a folder on your computer, or a GitHub repository. The status button in the top bar shows whether the plan is saved. Press it to see where the plan lives.

If you only keep a plan in this browser, keep a copy somewhere else too.

## This browser

- A new plan, and a plan you open from files, is kept in this browser.
- Mainspring saves each change a moment after you make it. The plan is still there after a reload.
- Nobody else can see the plan. Another browser or device does not have it.
- A sample plan opens without being stored. Your first edit saves a copy of it here.
- Two tabs cannot edit the same plan. A second tab can take over with "Open here instead". The first tab then becomes read-only.

## A folder on this computer

- Chrome and Edge on a computer can open a folder and save into it.
- Save writes the changed files into the folder. Save with Ctrl or Cmd+S.
- The setting "Save to the folder automatically" saves for you as you work. It is one setting for this browser, in Settings.
- After a reload, Mainspring may ask you to allow access to the folder again. Your edits stay in this browser meanwhile. Press Save to write them, or turn on saving automatically.
- If another program changes a file in the folder, Mainspring reads it again when you come back to the page. If you also changed the plan, Mainspring merges the two.

Safari, Firefox, Android, and iPhone and iPad cannot open a folder. There you can open copies of files and export them.

## A GitHub repository

- Sign in to GitHub, then choose a repository, a branch and a folder. Open the plan from there.
- The Sync panel names the branch. Press it to open the plan on another branch or to make a new one. Changes that you have not committed stay with their branch, and a new branch takes them along.
- Past versions, in the Sync panel, lists the commits that changed the plan. Press one to look at it. It is read only, and Restore gives your plan its text again as one change that you can undo.
- Commit writes the changed files to the branch as one commit. The commit message is written from the change to the schedule. You can edit it.
- Before a commit, Mainspring checks the schedule. If the plan has errors, the Commit sheet lists them and the button reads Commit anyway.
- Mainspring never deletes a file on GitHub. It never overwrites a commit that someone else made.
- "Save to GitHub" saves a plan that is only in this browser into a folder of a repository that has no plan in it yet.

## Offline

- After one visit, the app opens and schedules without a connection. Settings says "Ready to work offline" when it is ready.
- Plans in this browser keep working offline.
- A folder plan saves to your computer, so it does not need a connection.
- A GitHub commit made offline waits in a queue. It is sent when you are back online, in the order you made it.
- Pulling changes from GitHub and merging them need a connection.

## What the browser may clear

- A browser can clear a site's stored data when it runs short of space, or when you clear the site's data. Mainspring cannot stop that.
- Safari may clear a site's stored data after about seven days without a visit to the site. This applies to Safari on a Mac, and to Safari on iPhone and iPad. It is most likely on iPhone and iPad.
- Mainspring asks the browser to keep its storage. The browser may say no. Settings shows the answer, and how much space is used.
- If the browser has cleared the plans Mainspring kept, a notice under the top bar says so until you dismiss it. Plans in a folder or on GitHub are not affected.

## How to keep a copy

- **Export** downloads the plan. A plan with one file downloads as a `.tjp` file. A plan with more files downloads as a `.zip`. On iPhone and iPad, Export uses the share sheet when it is available.
- **A folder** keeps the plan on your computer. Save writes to it.
- **GitHub** keeps the plan in a repository, with its history. Commit writes to it.

For a plan you care about, keep a copy on GitHub or in a folder, and export it from time to time.

## Conflicts

A conflict happens when someone else changed the same tasks or settings as you, and their changes arrive. Mainspring does not choose a side for you.

The conflict view:

- says how many conflicts there are, and names the commit that changed the plan;
- groups each conflict by task or resource, and shows your version, their version and the version before both;
- offers Keep mine, Take theirs, or Edit, to write the text yourself;
- shows text and blocks side by side, with Keep both where both versions can stay;
- offers Later, which closes the view and keeps your text and the conflict;
- offers Download both versions, as a `.zip` with your files and theirs;
- checks the schedule when you apply the merge. Commit merge is available only when the check passes.

A merge can also be clean as text and still change the schedule. Mainspring then stops before it commits and shows what is new. A new error must be fixed first. A new warning can be accepted with one press.

## Settings

Open Settings from the sync panel or from the app's details. Settings has these sections:

- **Offline:** whether the app is ready to work offline.
- **Storage:** where your plans are kept, how much space is used, and whether the browser keeps them.
- **Install:** the install button, or the steps for iPhone and iPad.
- **Updates:** the version, a check for a newer one, and Reload.
- **Folder plans:** on browsers that can open a folder.
- **GitHub:** your account, and Sign out.

Sign out removes the GitHub token from this device. To revoke the Mainspring app on GitHub, use GitHub's settings.

## Install

- **Chrome and Edge on a computer or Android:** choose Install app in Settings, or accept the install prompt.
- **Safari on a Mac:** choose File, then Add to Dock. Settings does not show this.
- **iPhone and iPad:** tap Share, then Add to Home Screen. Settings shows these steps.

Installing is optional. The app works in the browser too. An app added to the Home Screen on iPhone or iPad keeps its own plans, apart from the browser's.
