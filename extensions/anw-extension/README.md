# Action Network Worldwide — browser extension

A Chrome/Edge (Manifest V3) extension that works beside you on a funder's application form.
It opens as a side panel, so the funder's form stays in view, and does two jobs:

- **Funder's form**: reads the step of the form you see into your proposal, and fills your
  proposal's answers back into that step, one step at a time.
- **Curation** (curators only): sends selected text and the page address to Action Network
  Worldwide for curation, from the panel, the right-click menu or `Ctrl/Cmd+Shift+A`.

Until v0.2.0 this was the *ANW Curator* extension. It was rebuilt from scratch; the curation
features carried over, and a Curator token no longer connects it.

## Install (load unpacked)

Chrome installs this from a **folder**, not the zip, and reads that folder from disk every time
the browser starts. Keep the folder somewhere permanent.

1. Download `anw-extension-v<version>.zip` from the
   [Releases page](https://github.com/welt-weit/anw-downloads/releases) and **unzip it**.
2. **Move the unzipped `anw-extension` folder somewhere permanent**, such as `~/Documents/`.
   Not Downloads or a temporary folder: if the folder moves or disappears, the extension stops
   working the next time the browser starts.
3. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
4. Click **Load unpacked** and choose the `anw-extension` folder.
5. Click the extension's toolbar icon. The side panel opens; click **Connect to my account** and
   allow access on the page that opens. You don't copy or paste a token.

To update, replace the folder's contents with the new version and click **reload ↻** on the
extension's card in `chrome://extensions`. The connection survives updates.

## Working on a funder's form

1. Start the proposal on the platform, then open the funder's form in the same browser and sign
   in there as usual.
2. Open the side panel and choose the proposal.
3. **Read this step.** The first time, the browser asks whether the extension may read this
   site. It asks once per site and never for all sites. You see the fields of the step, whether
   each is new or already in the proposal, and where files to upload will go. Give the step a
   name if you like, then add it.
4. Write the answers in the proposal, alone or with your partners.
5. Come back to the same step in the funder's form and click **Fill in answers**. Filled fields
   are outlined in blue; fields to check are outlined in orange. The panel lists what was filled,
   what to check, what to do yourself and what was not answered yet. Fields about your
   organization (its name, country, registration number, website, funder ids) are typed in from
   its profile; the address and email come from its invoicing details, and only for someone who
   may see its finances.
6. Check the step, then click the funder's own **Next** or **Save**. The extension never clicks
   them. Read the next step and repeat. When you are done, click **That was the last step**.

**What the extension never does:**
- click Next, Save or Submit;
- fill in bank details or a phone number;
- upload a file;
- tick a box that confirms something on your behalf;
- fill a table or a searchable pick list (it tells you to do those yourself);
- overwrite what is already typed in the form, unless you tick **Replace what is already typed**.

**What it reads:** only the step you see when you click **Read this step**: the label, help
text, limits and options of each field, and where the field sits on the page. **It never sends
what you typed into the funder's form.**

**What it handles:**
- text fields and text areas;
- rich-text editors, including editors in a frame such as TinyMCE;
- dropdowns;
- radio buttons and checkboxes, both native ones and custom ones built from ARIA roles;
- switches and list boxes;
- file uploads, which are listed for you;
- tables of inputs;
- fields inside web components (open shadow roots) and in frames from the same site.

A part of the page served from another site, such as an embedded form service, is read only if
you allow that site too. Otherwise the panel tells you which site it is.

## How it works

| File | Role |
| --- | --- |
| `manifest.json` | MV3 manifest |
| `background.js` | Service worker: opens the panel, accepts the connection, runs curation from the context menu and keyboard |
| `sidepanel.html/.css/.js` | The panel |
| `api.js` | Talks to the platform |
| `form-agent.js` | Injected into the funder's page when you click Read or Fill: draws the step as standard markup, and fills answers |
| `form-steps.js` | Pure step logic: merging frames, step numbers, grouping results |
| `connect-relay.js` | Runs only on the platform's connect page and passes the new connection to the extension |

**Connecting.** **Connect to my account** opens the platform's connect page with a one-time code.
When you allow access there, the platform creates a token for this browser and hands it to the
extension through `connect-relay.js`. The extension accepts it only from the platform's own page,
only with the code it issued, and only within 15 minutes. The token is stored in
`chrome.storage.local` in this browser profile. It is limited to your proposals, plus curation if
you are a curator. Remove it any time under **Settings → Integrations** on the platform.

**Proposal calls** go to the platform's MCP endpoint (`call_proposal_api`). That endpoint runs the
platform's own routes as you, with every permission check they carry, so the extension can do
exactly what you can do on the site and nothing more.

**Reading a step** sends the platform a *snapshot*: a plain `<form data-anw-snapshot>` with one
empty control per field and a `data-anw-locate` on each one (`id`, `name`, `label`, `path`,
`frame`). The platform reads that markup without AI and keeps the locate with each question, so a
later **Fill in answers** finds the field again. A field is matched by its id, its name or its
path, and only if the label agrees. Otherwise it is matched by a label that is unique on the page.

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | The panel beside the funder's form |
| `activeTab`, `scripting` | Read and fill the step you are on, when you click |
| optional host access, per site | Asked the first time you read a site's form; never at install |
| `storage` | The connection and which proposal goes with which site |
| `contextMenus`, `notifications` | Curation from the right-click menu |
| `api.actionnetwork.world` | Calls to the platform |

## Developing

The tests use their own toolchain inside this folder. None of it is packaged.

```bash
yarn install
yarn test                  # unit tests: the agent in a test DOM, the step logic, the answer text
yarn playwright install chromium   # once
yarn test:browser          # real Chromium with the extension loaded, on a two-step fixture form
yarn test:visual           # every panel state, light/dark/narrow, compared with saved pictures
yarn test:visual:update    # save new pictures, after looking at what changed
yarn store:screenshots     # the store images, from the real panel (store/screenshots/)
yarn walkthrough           # one picture per action, form and panel side by side (store/walkthrough/, not committed)
yarn test:local            # the whole chain against a LOCAL platform: sign in, Allow, real reader, add, fill
                           # needs anw-api :9085 + anw-portal :8086 and ANW_E2E_EMAIL / ANW_E2E_PASSWORD;
                           # deletes the proposal it starts and revokes its token
```

`tests/browser/panel.visual.spec.js` compares each panel state with the pictures in
`tests/browser/__screenshots__/`, to a few pixels, so a changed label or colour fails. They are this
machine's (`-darwin` in the name; fonts differ between systems), so the release workflow runs only
`yarn test:browser`. A change you meant: run `test:visual:update`, then look at the new pictures
before keeping them.

`tests/browser/panel.spec.js` drives the real side panel against a stand-in platform
(`tests/browser/platform.js`): repeated rounds on the same form, a platform that never answers, a
page that reloads, a stopped worker, and the connect handshake. Nothing in the extension may wait
without a limit; add a case there for anything new that waits.

When `form-agent.js` changes, bump its `VERSION`, so a page holding the older agent gets the new one.
Releases: tag `extension-v<manifest version>` (`.github/workflows/extension-release.yml`).
The store listing is in `store/LISTING.md`.

The browser suite has one more test, which sends a step to a running local platform and checks
what it reads. It runs only when you set `ANW_TEST_API`, `ANW_TEST_TOKEN` and
`ANW_TEST_PROPOSAL`. It is a dry run and adds nothing to the proposal.

**Settings → For developers** switches the extension to a local platform at `localhost`.

`bash build.sh` packages `dist/anw-extension-v<version>.zip`. It packages only the files it lists
and fails if a script the extension loads is missing from that list. To regenerate the icons
after editing `icon.svg`:

```bash
for s in 16 48 128; do rsvg-convert -w $s -h $s icon.svg -o icons/icon-$s.png; done
```
