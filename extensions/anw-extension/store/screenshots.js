// Makes the Chrome Web Store screenshots from the real extension: the side panel beside the test
// form, after reading a step and after filling it, at the store's 1280×800. The data is the test
// form's and the stand-in platform's (tests/browser/platform.js), made up for the purpose.
//
//   yarn store:screenshots     → store/screenshots/*.png
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { API, FORM, FORM_URL, PROPOSAL, platform } from '../tests/browser/platform.js'
import { ANSWERS, LOOK } from './look.js'

const EXT = fileURLToPath(new URL('..', import.meta.url))
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url))
const W = 1280
const H = 800
const PANEL_W = 400

mkdirSync(OUT, { recursive: true })
// The sheets are put together in a browser of their own: a new tab beside the panel would be a tab
// switch, and the panel rightly forgets the step it read when the member switches tabs.
const composer = await chromium.launch()
const context = await chromium.launchPersistentContext(join(tmpdir(), `anw-ext-shots-${Date.now()}`), {
  channel: 'chromium',
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
})
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  const api = platform({ form: FORM.replace('</style>', `${LOOK}</style>`), answers: ANSWERS })
  await context.route(`${API}/**`, (r) => api.handle(r))
  await worker.evaluate(() =>
    chrome.storage.local.set({
      anwEnv: 'production',
      anwToken: 'anw_screenshot',
      anwScopes: ['applications:read', 'applications:write'],
      anwName: 'Browser extension (Chrome)',
    }),
  )

  const panel = await context.newPage()
  await panel.setViewportSize({ width: PANEL_W, height: H })
  await panel.goto(`chrome-extension://${id}/sidepanel.html`)
  await panel.locator('#proposal').waitFor()
  await panel.waitForFunction((v) => document.querySelector('#proposal')?.value === v, PROPOSAL)
  const page = await context.newPage()
  await page.setViewportSize({ width: W - PANEL_W, height: H })
  await page.goto(FORM_URL)
  await page.bringToFront()

  const side = async (name) => {
    // The funder's tab is the active one (bringing it forward is not a tab switch): this makes it paint.
    await page.bringToFront()
    const left = (await page.screenshot()).toString('base64')
    const right = (await panel.screenshot()).toString('base64')
    const sheet = await composer.newPage()
    await sheet.setViewportSize({ width: W, height: H })
    await sheet.setContent(
      `<body style="margin:0;display:flex;background:#fff">
        <img src="data:image/png;base64,${left}" width="${W - PANEL_W}" height="${H}">
        <img src="data:image/png;base64,${right}" width="${PANEL_W}" height="${H}" style="border-left:1px solid #d0d7de">
      </body>`,
    )
    await sheet.screenshot({ path: join(OUT, name) })
    await sheet.close()
  }

  // 1 — step 1 read: what will be added to the proposal.
  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await side('1-read-this-step.png')

  // The member adds it, fills it, completes the rest and presses the funder's own Next.
  await panel.locator('#add-step').click()
  await panel.locator('#read-result .tag.ok').waitFor()
  await panel.locator('#fill').click()
  await panel.locator('#fill-result .result-group').first().waitFor()
  await panel.locator('#fill:enabled').waitFor()
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'NGO' }).click()
  await page.locator('#next').click()
  await page.locator('#step-2').waitFor()

  // 2 — step 2 read, added and filled: the answers are in the page; Submit stays the member's.
  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await panel.locator('#add-step').click()
  await panel.locator('#read-result .tag.ok').waitFor()
  await panel.locator('#fill').click()
  await panel.locator('#fill-result .result-group').first().waitFor()
  await panel.locator('#fill:enabled').waitFor()
  await side('2-fill-in-answers.png')

  // The small promo tile the store asks for, 440×280.
  const icon = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8')
  const tile = await composer.newPage()
  await tile.setViewportSize({ width: 440, height: 280 })
  await tile.setContent(
    `<body style="margin:0;width:440px;height:280px;box-sizing:border-box;padding:32px;background:#1d4ed8;color:#fff;
      font:16px/1.4 system-ui,sans-serif;display:flex;flex-direction:column;justify-content:space-between">
      <div style="display:flex;align-items:center;gap:12px">
        <div style="width:48px;height:48px;background:#fff;border-radius:12px;display:grid;place-items:center">
          <div style="width:36px;height:36px">${icon}</div></div>
        <strong style="font-size:18px">Action Network Worldwide</strong></div>
      <div style="font-size:26px;font-weight:700;line-height:1.2">Funders’ forms,<br>step by step,<br>beside your proposal.</div>
    </body>`,
  )
  await tile.locator('svg').evaluate((svg) => {
    svg.setAttribute('width', '36')
    svg.setAttribute('height', '36')
  })
  await tile.screenshot({ path: join(OUT, 'promo-small-440x280.png') })
  await tile.close()
  console.log(`Screenshots in ${OUT}`)
} finally {
  await context.close()
  await composer.close()
}
