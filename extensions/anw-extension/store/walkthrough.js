// Every action of the extension, one picture each: the funder's form and the side panel side by
// side, a caption saying what was just done, and the control that did it outlined. Made from the
// real extension against the stand-in platform (tests/browser/platform.js), with made-up data.
//
//   yarn walkthrough            → store/walkthrough/NN-*.png (not committed)
import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { API, FORM, FORM_URL, PROPOSAL, platform } from '../tests/browser/platform.js'
import { ANSWERS, LOOK } from './look.js'

const EXT = fileURLToPath(new URL('..', import.meta.url))
const OUT = fileURLToPath(new URL('./walkthrough/', import.meta.url))
const W = 1280
const H = 800
const PANEL_W = 400
const CAPTION_H = 56

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const composer = await chromium.launch()
const context = await chromium.launchPersistentContext(join(tmpdir(), `anw-ext-walk-${Date.now()}`), {
  channel: 'chromium',
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
})
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  const api = platform({ form: FORM.replace('</style>', `${LOOK}</style>`), answers: ANSWERS })
  await context.route(`${API}/**`, (r) => api.handle(r))
  // The connect page itself is the platform's; the walkthrough starts connected.
  await worker.evaluate(() =>
    chrome.storage.local.set({
      anwEnv: 'production',
      anwToken: 'anw_walkthrough',
      anwScopes: ['applications:read', 'applications:write'],
      anwName: 'Browser extension (Chrome)',
    }),
  )

  const panel = await context.newPage()
  await panel.setViewportSize({ width: PANEL_W, height: H })
  await panel.goto(`chrome-extension://${id}/sidepanel.html`)
  await panel.waitForFunction((v) => document.querySelector('#proposal')?.value === v, PROPOSAL)
  const page = await context.newPage()
  await page.setViewportSize({ width: W - PANEL_W, height: H })
  await page.goto(FORM_URL)
  await page.bringToFront()

  // Outlines what was used (in the panel or the page), for the picture only.
  const mark = (loc) => loc.evaluate((el) => {
    el.dataset.walkMark = el.style.outline
    el.style.outline = '3px solid #f59e0b'
    el.style.outlineOffset = '2px'
  })
  const unmark = (frame) =>
    frame.evaluate(() => {
      for (const el of document.querySelectorAll('[data-walk-mark]')) {
        el.style.outline = el.dataset.walkMark
        el.style.outlineOffset = ''
        delete el.dataset.walkMark
      }
    })

  let n = 0
  const shot = async (slug, caption, marked = []) => {
    for (const l of marked) await mark(l)
    await page.bringToFront()
    const left = (await page.screenshot()).toString('base64')
    const right = (await panel.screenshot({ fullPage: false })).toString('base64')
    await unmark(page)
    await unmark(panel)
    n++
    const sheet = await composer.newPage()
    await sheet.setViewportSize({ width: W, height: H + CAPTION_H })
    await sheet.setContent(
      `<body style="margin:0;background:#fff;font:600 18px/1.3 system-ui,sans-serif">
        <div style="height:${CAPTION_H}px;box-sizing:border-box;padding:16px 24px;background:#111827;color:#fff">
          <span style="color:#f59e0b">${n}.</span> ${caption}</div>
        <div style="display:flex">
          <img src="data:image/png;base64,${left}" width="${W - PANEL_W}" height="${H}">
          <img src="data:image/png;base64,${right}" width="${PANEL_W}" height="${H}" style="border-left:1px solid #d0d7de">
        </div>
      </body>`,
    )
    await sheet.screenshot({ path: join(OUT, `${String(n).padStart(2, '0')}-${slug}.png`) })
    await sheet.close()
  }
  const settle = (button) => panel.locator(`${button}:enabled`).waitFor()

  await shot('open', 'The member opens the funder’s form; the panel has picked the proposal for this site.', [
    panel.locator('#proposal'),
  ])

  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await shot('read-step-1', '“Read this step”: every field on the page, as questions to add. Nothing typed is sent.', [
    panel.locator('#read'),
    panel.locator('#read-result ul'),
  ])

  await panel.locator('#add-step').click()
  await panel.locator('#read-result .tag.ok').waitFor()
  await shot('add-step-1', '“Add 3 to the proposal”: the questions are in the proposal; filling in is next (blue).', [
    panel.locator('#read-result .tag.ok'),
    panel.locator('#fill'),
  ])

  await panel.locator('#fill').click()
  await panel.locator('#fill-result .result-group').first().waitFor()
  await settle('#fill')
  await shot('fill-step-1', '“Fill in answers”: done answers go into their fields; the rest is listed for the member.', [
    page.locator('#org_name'),
    panel.locator('#fill-result'),
  ])

  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'NGO' }).click()
  await shot('member-answers', 'The member answers what the proposal has no answer for, on the funder’s own form.', [
    page.locator('#country'),
    page.locator('[role="radio"]', { hasText: 'NGO' }),
  ])

  await page.locator('#next').click()
  await page.locator('#step-2').waitFor()
  await panel.waitForFunction(() => !document.querySelector('#fill-result').childElementCount)
  await shot('funder-next', 'The member presses the funder’s own Next. The panel forgets step 1; reading is next again.', [
    page.locator('#counter'),
    panel.locator('#read'),
  ])

  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await shot('read-step-2', 'Step 2 read: the file upload is marked “goes to Deliveries”.', [panel.locator('#read-result ul')])

  await panel.locator('#add-step').click()
  await panel.locator('#read-result .tag.ok').waitFor()
  await panel.locator('#fill').click()
  await panel.locator('#fill-result .result-group').first().waitFor()
  await settle('#fill')
  await shot('fill-step-2', 'Step 2 added and filled. The upload and the confirm box are left to the member; Submit too.', [
    page.locator('#summary'),
    panel.locator('#fill-result'),
  ])

  await panel.locator('#last-step').click()
  await settle('#last-step')
  await shot('last-step', '“That was the last step”: the proposal knows the form has 2 steps, all brought in.', [
    panel.locator('#proposal-meta'),
  ])

  // What happens when something is not right.
  await page.reload()
  await page.locator('#org_name').waitFor()
  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await page.locator('#org_name').fill('Example Water Trust')
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'NGO' }).click()
  // A step swapped by a script, with no click the form reader could see: Add's own check refuses.
  await page.evaluate(() => {
    document.getElementById('step-1').classList.remove('on')
    document.getElementById('step-2').classList.add('on')
  })
  await page.locator('#step-2').waitFor()
  await panel.locator('#add-step').click()
  await panel.locator('#form-error').filter({ hasText: 'another step' }).waitFor()
  await shot('step-changed', 'The page changed step by itself after the read: Add is refused, so the wrong step is never added.', [
    panel.locator('#form-error'),
  ])

  await panel.locator('[data-tab="settings"]').click()
  await shot('settings', 'Settings: how long the connection lasts, and Disconnect.', [panel.locator('#disconnect')])

  console.log(`${n} pictures in ${OUT}`)
} finally {
  await context.close()
  await composer.close()
}
