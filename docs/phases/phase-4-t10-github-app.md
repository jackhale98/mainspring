# T10 checklist: the GitHub App and the sign-in relay

About 20 minutes, once. Only you can do these steps, because they happen in your GitHub and
Cloudflare accounts. Until they are done, the app offers only "Use a token instead", and that keeps
working afterwards too.

Decisions behind this: ADR-0019 #2, phase-4.md 7.3 (option B) and section 20. GitHub's own pages:
[registering an app](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app),
[the device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app),
[refreshing tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
(read 2026-12-22).

## 1. Register the app

On GitHub: your picture, Settings, Developer settings, GitHub Apps, **New GitHub App**.

| Field | Value |
| --- | --- |
| GitHub App name | `Mainspring`. Names are unique on GitHub: if it is taken, use `Mainspring Planner` or similar |
| Homepage URL | `https://jackhale98.github.io/mainspring/` |
| Callback URL, Setup URL | Leave empty |
| Expire user authorization tokens | **On** (tokens last 8 hours and are renewed) |
| Request user authorization (OAuth) during installation | Off |
| Enable Device Flow | **On** |
| Webhook, Active | **Off** |
| Repository permissions, Contents | **Read and write** |
| Repository permissions, Issues | **Read and write**. Not used yet: it is for small tasks (ADR-0021), and adding it later would make everyone who installed the app approve again |
| Repository permissions, Metadata | Read-only (GitHub sets it) |
| Every other permission | No access |
| Where can this GitHub App be installed? | **Only on this account** for now; **Any account** at the release |

- [ ] Create the app.
- [ ] Copy the **Client ID** (not the App ID). It is public.
- [ ] Do **not** create a client secret or a private key (see "No secret" below).
- [ ] On the app's page choose **Install App**, then "Only select repositories", and pick one test
      repository.

## 2. Put up the relay

GitHub's two sign-in addresses do not answer a web page directly, so a small worker passes those two
calls on. It never sees a plan: the app reads and writes repositories at `api.github.com` itself.

The worker is in this repository: `relay/worker.ts`, with its settings in `relay/wrangler.jsonc` and its
tests in `relay/worker.test.ts`. It keeps no secret, stores nothing and logs nothing. Cloudflare builds
it from the repository, so a later change to it deploys itself.

First, `CLIENT_ID` in `relay/wrangler.jsonc` on `main` must be the app's Client ID (public). Then, in the
Cloudflare dashboard: Workers & Pages, **Create application**, **GitHub**, and choose `mainspring`.

| Setting | Value |
| --- | --- |
| Project name | `mainspring-sign-in` (it must match `relay/wrangler.jsonc`) |
| Production branch | `main` |
| Root directory | `relay` |
| Build command | Leave empty |
| Deploy command | `npx wrangler deploy` (the default) |
| Build watch paths, if offered | `relay/*` |

- [ ] Save and Deploy, and copy the address, for example `https://mainspring-sign-in.<you>.workers.dev`.

`ALLOWED_ORIGINS` in the same file is `https://jackhale98.github.io` (no path and no final slash). Change
both values in the file, not in the dashboard: each deploy writes the file's values again.

- [ ] Check that it answers, with your address and Client ID filled in:

```sh
curl -s -X POST https://mainspring-sign-in.<you>.workers.dev/github/login/device/code \
  -H 'Origin: https://jackhale98.github.io' -H 'Content-Type: application/json' \
  -d '{"client_id":"<Client ID>"}'
```

It should print a `device_code` and a `user_code`. `device_flow_disabled` means the Device Flow box in
step 1 is off. An empty answer means the origin or the Client ID does not match `relay/wrangler.jsonc`.

## 3. Tell the build

In the Mainspring repository: Settings, Secrets and variables, Actions, the **Variables** tab (not
Secrets: both values are public).

- [ ] `PUBLIC_GITHUB_RELAY_ORIGIN`: the worker's address, `https://`, with no path and no final slash.
- [ ] `PUBLIC_GITHUB_APP_CLIENT_ID`: the Client ID.
- [ ] Run the "Pages preview" workflow again (Actions, Pages preview, Run workflow).

`pages.yml` hands both to the build, which also adds the relay to the page's security policy. If either
is missing or malformed, the build leaves the sign-in button out.

## 4. Try it

- [ ] On the Pages site, open a plan from GitHub and choose the GitHub sign-in. Enter the code at
      `github.com/login/device`.
- [ ] Only the test repository is listed. Open a plan from it, change something and commit.
- [ ] Come back after 8 hours, or the next day. The app should still be signed in: that is the token
      renewal working without a secret.
- [ ] Sign out, and check that the app asks again.
- [ ] Do the same on the iPhone home-screen app and Android Chrome (part of the 18.15 smoke).

## No secret

ADR-0019 #2 says the relay holds the client secret, for renewing tokens. GitHub's page on refreshing
says `client_secret` is required "unless the user access token was generated using the device flow",
and the device flow is the only one Mainspring uses. So this relay holds no secret, and there is
nothing in it to leak. The user agreed on 2026-12-22, and
ADR-0019 #2 is amended. If the 8-hour check in step 4 fails, a secret and one line in the
worker put it back as the ADR first had it.

## If the site moves to its own domain

The same app carries on: keep its Client ID, and nobody has to install or approve it again. The device
flow has no callback address, so GitHub does not tie the sign-in to the site's address.

- [ ] In the app's settings, change the Homepage URL.
- [ ] In `relay/wrangler.jsonc`, add the new address to `ALLOWED_ORIGINS` (after a comma), and keep the old one until everyone has moved.
- [ ] In the Mainspring repository, set the custom domain for Pages, and change `MAINSPRING_BASE` in
      `.github/workflows/pages.yml` from `/mainspring/` to `/`.
- [ ] The worker can stay at its `workers.dev` address. If it moves, change `PUBLIC_GITHUB_RELAY_ORIGIN`.

**A browser keeps its data per address.** On the new address everyone signs in again and installs the app
again, and work kept only in the browser stays behind at the old one. GitHub Pages is expected to send the
old address on to the new one (its documentation does not say so plainly), and then that work is hard to
reach: commit it, or export the plan files, **before** the domain is set.

## If something goes wrong

- **Turn sign-in off:** delete the two repository variables and run the Pages workflow again. "Use a
  token instead" stays.
- **Stop every sign-in:** suspend the app's installation, or delete the app, on GitHub.
