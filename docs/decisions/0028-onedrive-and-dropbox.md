# ADR-0028: OneDrive and Dropbox

Status: **Accepted**, 2026-12-23. The user agreed to quick checks and an automatic merge, with live co-editing only if people ask
for it, and to the five decisions at the end of phase-5.md, "Release 8".

## Context

- The app has a provider interface, a three-way merge, a conflict view, and sync for a folder and for GitHub (ADR-0019). It is a
  static page; the only server is the relay for GitHub's sign-in.
- Both services sign a page in with PKCE and without a secret. Microsoft ends a page's sign-in after 24 hours.
- Neither can write several files as one step. Both can refuse a write to a file that has changed.
- Push messages need a server. Microsoft's change feed covers a whole drive.
- Organizations can stop their people from approving an app, and by default many do for access to shared files.
- Dropbox's page for browser code puts the token in the address, which our rules forbid. Its servers also take it as a header from our
  origin (checked 2026-12-23).

## Decision

1. **One behaviour for both services**, behind the existing provider interface. `fetch` only, no vendor library, no relay, no vendor
   picker.
2. **The merge base is what this device last read or wrote**, kept in this browser. Nothing of ours is stored beside the plan.
3. **Every write is conditional on the version that was read.** New files first, the main file last. The app never forces, deletes or
   renames.
4. **What is being sent is stored first**, so a save that was cut off or whose answer was lost is recognised and not merged against
   itself.
5. **The app checks every 30 seconds while it is in use,** and on opening, returning, reconnecting and before a save. It waits when the
   service says so.
6. **It saves by itself,** except a version with new errors, and a merge until it schedules.
7. **The smallest permission that does the job:** a person's own files at Microsoft, and shared files only when one is opened. At
   Dropbox the whole Dropbox: a plan stands beside the project's other files.
8. **Sign-in is a full-page redirect.** Tokens are kept in IndexedDB or, by choice, for the session only. When a sign-in ends, edits
   stay and one tap signs in again.
9. **Real accounts first.** Conditional writes, browser access and the hosts are tried before the providers are built. If Dropbox does
   not take the token as a header, it is not shipped without a new decision.

## Consequences

- `connect-src` grows by the services' hosts, some with a wildcard, in builds that have the ids. This amends ADR-0020. Scripts still
  come only from our own origin.
- The sync core asks for a place's traits instead of whether it is GitHub. GitHub and folders behave as before.
- Two people see each other's changes within about a minute, not as they type.
- Microsoft users sign in again about once a day, usually with one tap.
- Work accounts may need their admin's approval. Verifying the app needs a domain of our own and a Microsoft partner account.
- Dropbox has to approve the app within two weeks of its 50th user.
