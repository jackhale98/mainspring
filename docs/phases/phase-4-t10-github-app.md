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
| Callback URL | `https://jackhale98.github.io/mainspring/app/`, exactly, with the last slash (step 5) |
| Setup URL | Leave empty |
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
- [ ] Do **not** create a private key. The client secret is step 5.
- [ ] On the app's page choose **Install App**, then "Only select repositories", and pick one test
      repository.

## 2. Put up the relay

GitHub's two sign-in addresses do not answer a web page directly, so a small worker passes those two
calls on. It never sees a plan: the app reads and writes repositories at `api.github.com` itself.

The worker is in this repository: `relay/worker.ts`, with its settings in `relay/wrangler.jsonc` and its
tests in `relay/worker.test.ts`. It stores nothing and logs nothing, and holds one secret (step 5).

- [x] Deployed on 2026-12-22 as `mainspring-sign-in`, at `https://mainspring-sign-in.fonur.workers.dev`.
- [x] Checked live: GitHub answers with a device code for the app's Client ID, and another site or another
      client id is refused.

It was deployed once, from the repository's code: a change to `relay/` does not deploy itself. Run
`npx wrangler deploy` in `relay/`, or connect the repository in Cloudflare (the worker's Settings, Builds;
root directory `relay`, no build command), and then each change on `main` is deployed. Change the two
values in `relay/wrangler.jsonc`, not in the dashboard: a deploy writes the file's values again.

To check it again:

```sh
curl -s -X POST https://mainspring-sign-in.fonur.workers.dev/github/login/device/code \
  -H 'Origin: https://jackhale98.github.io' -H 'Content-Type: application/json' \
  -d '{"client_id":"Iv23livCqB5LLtk1TS0U"}'
```

It should print a `device_code` and a `user_code`. `device_flow_disabled` means the Device Flow box in
step 1 is off. An empty answer means the origin or the Client ID does not match `relay/wrangler.jsonc`.

## 3. Tell the build

In the Mainspring repository: Settings, Secrets and variables, Actions, the **Variables** tab (not
Secrets: both values are public).

- [ ] `PUBLIC_GITHUB_RELAY_ORIGIN`: `https://mainspring-sign-in.fonur.workers.dev` (no path)
- [ ] `PUBLIC_GITHUB_APP_CLIENT_ID`: `Iv23livCqB5LLtk1TS0U`
- [ ] `PUBLIC_GITHUB_APP_SLUG`: the name in the app's address, `github.com/apps/<slug>`. Only needed if it is not
  `mainspring-planner`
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

## 5. Sign in without a code

Signing in on GitHub's own page needs a client secret in the relay (ADR-0019, amendment of 2026-12-22). Until it is
there, the app shows a code as before. Do the steps in this order; nothing has to be built or deployed again.

- [ ] On GitHub: Settings, Developer settings, GitHub Apps, your app, **Edit**. Under "Callback URL" enter
      `https://jackhale98.github.io/mainspring/app/`, exactly, with the last slash. Save changes.
- [ ] On the same page, under "Client secrets": **Generate a new client secret**, and copy it. GitHub shows it once.
- [ ] In Cloudflare: Workers & Pages, `mainspring-sign-in`, Settings, Variables and Secrets, **Add**. Type **Secret**,
      name `CLIENT_SECRET`, value: paste it. Deploy.
- [ ] In the app: "Open from GitHub…" now says "You approve on github.com and come straight back here".
- [ ] Try it on a computer, in the phone's browser, and in the home-screen app on the iPhone. If the last one does
      not come back into the app, use "Sign in with a code instead" there, and report it.

Never put the secret in a chat, an issue or a file. If it gets out: generate a new one on GitHub, replace the value in
Cloudflare, then delete the old one on GitHub. To go back to codes, delete the secret in Cloudflare.
Sign-ins made on GitHub's page then end within 8 hours, because GitHub renews them only with the secret: those people sign in
again, with a code.

## If the site moves to its own domain

The same app carries on: keep its Client ID, and nobody has to install or approve it again. GitHub
sends people back only to an address the app lists, so the new one has to be added.

- [ ] In the app's settings, change the Homepage URL, and add the new address's `…/app/` as a second Callback URL.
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
