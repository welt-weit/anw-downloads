# Chrome Web Store and Edge Add-ons listing

Everything the store forms ask for, ready to paste. Images: `yarn store:screenshots` writes them to
`store/screenshots/` from the real extension (made-up data; never commit a screenshot of a real
proposal). The zip to upload: `yarn build` → `dist/anw-extension-v<version>.zip`.

## Store listing

**Name:** Action Network Worldwide

**Summary** (132 characters at most):
> Work on a funder's application form beside your proposal: bring in its questions step by step and fill in your finished answers.

**Category:** Productivity → Workflow & Planning · **Language:** English

**Description:**

> Funders' application forms are long, sit behind a sign-in and show one step at a time. The Action Network Worldwide extension opens beside the form, in your browser's side panel, and works through it with you.
>
> **Read this step.** Bring the questions of the step you see into your proposal on Action Network Worldwide: labels, help text, word limits, choices and required fields. Nothing you typed into the form is sent.
>
> **Fill in answers.** Put your proposal's finished answers into the matching fields on the step. Each filled field is outlined so you can check it. Fields to handle yourself, such as file uploads and declarations, are listed.
>
> **You stay in charge.** The extension never presses Next, Save or Submit, never ticks a box that confirms something on your behalf, and never overwrites what is already typed unless you ask it to.
>
> **Your access, site by site.** It reads a website only after you allow it for that site, and only when you click.
>
> You need an Action Network Worldwide account with the Solo plan or higher. Connect the extension from its side panel; no token to copy.

**Images:**
- Icon: `icons/icon-128.png`
- Screenshots (1280×800): `store/screenshots/1-read-this-step.png`, `store/screenshots/2-fill-in-answers.png`
- Small promo tile (440×280): `store/screenshots/promo-small-440x280.png`

**Official URL / homepage:** https://actionnetwork.world · **Support URL:** https://actionnetwork.world/support

## Privacy practices

**Single purpose:**
> Helps members of Action Network Worldwide work on funders' application forms from their browser, beside their proposal on the platform: bringing a form's questions into the proposal and filling the proposal's answers back into the form.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `sidePanel` | The extension's whole interface is a side panel, so it stays open beside the funder's form while the member works through it. |
| `activeTab` | Reads or fills the form in the tab the member is on, when they click a button in the panel. |
| `scripting` | Injects the form reader into the funder's page, only on the member's click, to read the step's fields or fill in answers. |
| `storage` | Keeps the connection to the member's account and the proposal they last chose for each website, on their device. |
| `contextMenus` | For curators only: a right-click item to send selected text to Action Network Worldwide for curation. |
| `notifications` | For curators only: says when sending a selection to curation failed. |
| Host `https://api.actionnetwork.world/*` | The platform's API, where the member's proposals are read and written. |
| Optional hosts `https://*/*`, `http://*/*` | Funders' forms are on any website. Access is requested for one site at a time, the first time the member reads a form there, never at install. |

**Remote code:** No. All code ships in the package.

**Data usage** (what to tick):
- *Website content:* yes. On the member's click, the structure of the form step they see (labels, help text, choices, limits), and for curators the text they select.
- *Authentication information:* yes. The access token that connects the extension to the member's account, kept on their device.
- *Web history:* see "Open" below. For curators only, the address of a page they send to curation.
- Everything else (personally identifiable information, health, financial, communications, location, user activity): no.

**Certifications** (all three apply):
- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** https://actionnetwork.world/privacy. Section 4.20 covers the extension and carries the Limited Use statement. It is drafted in `anw-api/content/legal/privacy-policy.html` and must be published BEFORE the listing is submitted.

## Account and declarations (owner, 2026-12-04)

- **Developer account:** support@actionnetwork.world, which also pays the one-time registration fee.
  It is the contact address on the listing.
- **Non-trader:** Action Network Worldwide is a non-profit. (The EU rule looks at whether the item is
  part of a commercial activity, not the legal form; the extension itself is free, though it
  connects to paid plans. Revisit if the store or a lawyer says otherwise.)

## Before submitting

- Publish the privacy policy with section 4.20.
- Build the store version without curation (single purpose); curators keep the full build.
- **Web history:** tick it for the curators' page address only if curation stays in the build.
