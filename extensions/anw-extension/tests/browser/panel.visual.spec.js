// What the member sees, compared with saved pictures: every state of the side panel, light and
// dark, at the usual width and a narrow one, plus the funder's form after filling. A change that
// moves anything shows here as a diff to look at, not as a passing test.
//
//   yarn test:visual          compare with the saved pictures
//   yarn test:visual:update   save new ones, after looking at what changed
//
// The pictures are this machine's (fonts differ between systems), so they carry the platform in
// their name and the release workflow does not run them. The data is the stand-in platform's.
import { expect, test } from '@playwright/test'
import { extensionHarness, ready } from './harness.js'
import { PROPOSAL, platform } from './platform.js'

const h = extensionHarness()
const WIDE = { width: 400, height: 720 }
const NARROW = { width: 320, height: 720 }

const ANSWERS = {
  'Organisation name': { text: 'Example Water Trust' },
  'Project summary': { text: 'We bring clean water to four villages.' },
  'Work plan': { text: 'Months 1–3: surveys. Months 4–9: drilling. Months 10–12: handover.' },
}

/**
 * The whole panel, however long it is. A few pixels of tolerance, never a share of the page: 1% of a
 * full panel is ~3,600 pixels, more than a button's whole label, so a ratio let unreadable dark-mode
 * buttons through as "unchanged" (2026-12-04).
 */
const looks = (panel, name) =>
  expect(panel).toHaveScreenshot(`${name}.png`, { fullPage: true, animations: 'disabled', maxDiffPixels: 30 })

async function readStep(panel) {
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await panel.locator('#add-step').waitFor()
}

async function addStep(panel) {
  await panel.locator('#add-step').click()
  await panel.locator('#read-result .tag.ok').waitFor()
}

async function fillStep(panel) {
  await panel.locator('#fill').click()
  await ready(panel.locator('#fill'))
  await panel.locator('#fill-result .result-group').first().waitFor()
}

async function toStepTwo(page) {
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'NGO' }).click()
  await page.locator('#next').click()
  await page.locator('#step-2').waitFor()
}

for (const scheme of ['light', 'dark']) {
  test.describe(`${scheme}`, () => {
    test('not connected', async () => {
      await h.inExtension(() => chrome.storage.local.clear())
      const panel = await h.context.newPage()
      await panel.setViewportSize(WIDE)
      await panel.emulateMedia({ colorScheme: scheme })
      await panel.goto(h.panelUrl())
      await panel.locator('#view-connect').waitFor()
      await looks(panel, `${scheme}-01-not-connected`)
      await panel.close()
    })

    test('a step from reading it to filling it in', async () => {
      const { panel, page, errors } = await h.setUp({ api: platform({ answers: ANSWERS }), panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await looks(panel, `${scheme}-02-ready`)
      await readStep(panel)
      await looks(panel, `${scheme}-03-step-read`)
      await addStep(panel)
      await looks(panel, `${scheme}-04-step-added`)
      await fillStep(panel)
      await looks(panel, `${scheme}-05-step-1-filled`)
      await toStepTwo(page)
      await page.bringToFront()
      await readStep(panel)
      await addStep(panel)
      await fillStep(panel)
      await looks(panel, `${scheme}-06-step-2-filled`)
      // The funder's form after filling: each filled field outlined, the rest left to the member.
      // Once, in light: the test form has no dark styles of its own.
      if (scheme === 'light')
        await expect(page).toHaveScreenshot('light-07-form-step-2-filled.png', {
          fullPage: true,
          animations: 'disabled',
          maxDiffPixels: 30,
        })
      expect(errors).toEqual([])
      await page.close()
      await panel.close()
    })

    test('the platform does not answer', async () => {
      const { api, panel, page } = await h.setUp({ panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await panel.evaluate(() => {
        globalThis.__anwRequestTimeoutMs = 1000
      })
      api.hangNext()
      await panel.locator('#read').click()
      await ready(panel.locator('#read'))
      await expect(panel.locator('#form-error')).toContainText('did not answer')
      await looks(panel, `${scheme}-08-not-answering`)
      await page.close()
      await panel.close()
    })

    test('the page moved on before the step was added', async () => {
      const { panel, page } = await h.setUp({ panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await readStep(panel)
      await page.locator('#org_name').fill('Example Water Trust')
      await toStepTwo(page)
      await panel.locator('#add-step').click()
      await expect(panel.locator('#form-error')).toContainText('another step now')
      await looks(panel, `${scheme}-10-step-changed`)
      await page.close()
      await panel.close()
    })

    test('the proposal cannot be read', async () => {
      const api = platform()
      api.refuse(`GET /v1/workspaces/${PROPOSAL}/form`, 404)
      const { panel, page } = await h.setUp({ api, panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await expect(panel.locator('#form-error')).toContainText('no longer exists')
      await looks(panel, `${scheme}-11-form-unreadable`)
      await page.close()
      await panel.close()
    })

    test('the connection has ended', async () => {
      const { api, panel, page } = await h.setUp({ panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      api.refuse(`GET /v1/workspaces/${PROPOSAL}/form`, 401)
      await panel.locator('#fill').click()
      await expect(panel.locator('#connect-status')).toContainText('Connect again')
      await looks(panel, `${scheme}-12-connection-ended`)
      await page.close()
      await panel.close()
    })

    test('a partner, who fills in but does not bring in questions', async () => {
      const { panel, page } = await h.setUp({ api: platform({ isLead: false }), panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await expect(panel.locator('#proposal-meta')).toContainText('only the lead')
      await looks(panel, `${scheme}-13-partner`)
      await page.close()
      await panel.close()
    })

    test('settings', async () => {
      const { panel, page } = await h.setUp({ panelSize: WIDE })
      await panel.emulateMedia({ colorScheme: scheme })
      await panel.locator('[data-tab="settings"]').click()
      await panel.locator('#view-settings').waitFor()
      // The version moves with every release; it is not what this picture checks.
      await expect(panel).toHaveScreenshot(`${scheme}-09-settings.png`, {
        fullPage: true,
        animations: 'disabled',
        maxDiffPixels: 30,
        mask: [panel.locator('#version')],
      })
      await page.close()
      await panel.close()
    })
  })
}

test('a narrow panel keeps every line readable', async () => {
  const { panel, page } = await h.setUp({ api: platform({ answers: ANSWERS }), panelSize: NARROW })
  await readStep(panel)
  await looks(panel, 'narrow-03-step-read')
  await addStep(panel)
  await fillStep(panel)
  await toStepTwo(page)
  await page.bringToFront()
  await readStep(panel)
  await addStep(panel)
  await fillStep(panel)
  await looks(panel, 'narrow-06-step-2-filled')
  // Nothing may run off the side: the page is no wider than the panel.
  expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(NARROW.width)
  await page.close()
  await panel.close()
})
