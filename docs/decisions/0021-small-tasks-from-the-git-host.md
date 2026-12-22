# ADR-0021: Small tasks from the git host's issues

Status: **Accepted**, 2026-12-22 (user: "I agree with your recommendations", phase-5.md section 15, decisions 4 to 6).
Amended 2026-12-22 with #7. Being built: phase-5.md releases 2 and 3. The GitHub App asks for the Issues permission from the start.
Source: the user, 2026-12-22 ("leverage what's often provided with git servers ... with notifications for
members of the repo if they're assigned something, and the ability to elevate a task to the actual project
plan?" and "is the framework for GitHub issues etc portable ...?"). Related: ADR-0019 (GitHub, sign-in),
`docs/phases/phase-4.md` section 37, polish 28 (the board).

## Context

- A TaskJuggler plan is a poor place for small work. A task with no size is a milestone, and `complete` has no
  effect on the scheduler.
- Mainspring has no server, so it cannot notify anyone. A git host can: it has members, assignment and mail.
- GitHub's issue endpoints work with the tokens Mainspring already gets, with the **Issues** permission (read to
  list, write to create). They answer a web page directly, so the sign-in relay is not involved.
- When a GitHub App asks for a new permission later, every account that installed it must approve again.

| Host | Issues API | Notifies an assignee | "Closes #12" in a commit | From a web page |
| --- | --- | --- | --- | --- |
| GitHub | Yes, up to 10 assignees | Yes | Default branch | Yes; sign-in needs the relay |
| GitLab | Yes; one assignee on the free tier | Yes | Default branch | OAuth with PKCE needs no secret |
| Forgejo, Gitea | Yes (Forgejo's documentation; Gitea not checked) | Not checked | Not checked | Only where the server turns CORS on; it is off by default |
| Bitbucket Cloud | **No.** Atlassian removed Issues on 2026-08-20 and points to Jira | - | - | - |

## Decision

1. **Issues stay in the host.** Mainspring lists, creates, assigns and closes them there. They are never copied
   into the plan's text, and never into the schedule. The list is kept for reading offline; a change needs a
   connection in the first version.
2. **"Add to plan" makes a real task.** It asks for a size and a place, writes the task through the edit API, and
   puts the link in the text with TaskJuggler's own `extend task { reference Issue "Issue" }`. So the link is in the
   plan for `tj3` too. Checked with TaskJuggler 3.8.4 on 2026-12-22.
3. **One owner per fact.** After that the plan owns dates and progress, and the issue owns discussion and
   assignment. When the task reaches 100 %, the commit message offers "Closes #12". Nothing syncs by itself.
4. **People are matched only when asked.** A resource gets a host login the first time a person picks one, as an
   attribute in the text. No guessing from names.
5. **A small interface, one adapter per host.** `IssueHost`: list, create, update, assignable people, link. GitHub
   first. It is apart from `StorageProvider`, since a plan in a folder could still use issues and Bitbucket
   storage would have none. What a host cannot do is a capability flag, not a special case in the views.
6. **Issues are off until asked for.** The permission is requested, but the app reads no issue until the person opens
   the list.
7. **Issues have a list and a board** (user, 2026-12-22: "Should we support list and kanban for GitHub issues as well?", and
   "That works" to this). The list opens first. An issue is open or closed, so what is between is a label:

   | Column | On GitHub |
   | --- | --- |
   | Not started | Open |
   | In progress | Open, with the label "in progress" |
   | Done | Closed |

   Start puts the label on and any other move takes it off. A repository that writes it "In Progress" or "in-progress"
   keeps its own; without one the app makes it on the first Start. No other label is read, shown or changed. Issues and
   the plan's tasks stay on boards of their own, since a task has dates and an issue has none.

## Consequences

- GitHub only works for plans saved to GitHub at first. **GitLab storage does not exist yet**, so GitLab issues come
  with, or after, a GitLab provider.
- The GitHub App should have **Issues: Read and write** from the start (the T10 checklist), or everyone approves
  it again later. A fine-grained token needs the same permission; without it the list says so, and saving
  plans still works.
- On a public repository, issues are public. Creating one says so first.
- Phase 5, with "My work" and the board: those two show plan tasks, and issues beside them, marked as such.

## Rejected

- **The status columns of GitHub Projects** for the board: another permission, and a project to set up per repository.
- **"Assigned" as In progress**: people are assigned work long before they start it.

- **Our own task service** (accounts, notifications): a server to run, and no offline use.
- **Two-way sync of dates and progress**: two owners of one fact, and conflicts that no merge can settle.
