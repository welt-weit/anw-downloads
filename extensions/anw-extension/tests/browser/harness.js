// What every browser test of the extension shares: one Chromium with the extension loaded, its
// storage, a connected member and the stand-in platform (platform.js) beside the test form.
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test } from '@playwright/test'
import { API, FORM_URL, PROPOSAL, platform } from './platform.js'

// ANW_EXT_DIR runs the suite against an unpacked build instead of the source (`yarn test:browser:store`).
const EXT = process.env.ANW_EXT_DIR || fileURLToPath(new URL('../..', import.meta.url))

export const ready = (button) => expect(button).toBeEnabled({ timeout: 15_000 })

/** Registers the browser for the calling spec file and returns what its tests use. */
export function extensionHarness() {
  const h = { context: null, extensionId: null }

  test.beforeAll(async () => {
    h.context = await chromium.launchPersistentContext(join(tmpdir(), `anw-ext-${process.pid}-${Date.now()}`), {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    })
    const worker = h.context.serviceWorkers()[0] ?? (await h.context.waitForEvent('serviceworker'))
    h.extensionId = new URL(worker.url()).host
  })

  test.afterAll(async () => {
    await h.context?.close()
  })

  h.panelUrl = () => `chrome-extension://${h.extensionId}/sidepanel.html`

  /**
   * Runs `fn` in an extension page, which reaches the same storage as the worker. The worker itself
   * is not used: a test stops it, and Playwright keeps a dead handle for a stopped worker.
   */
  h.inExtension = async (fn, arg) => {
    const page = await h.context.newPage()
    try {
      await page.goto(h.panelUrl())
      return await page.evaluate(fn, arg)
    } finally {
      await page.close()
    }
  }

  h.connected = () =>
    h.inExtension(() =>
      chrome.storage.local.set({
        anwEnv: 'production',
        anwToken: 'anw_test_token',
        anwScopes: ['applications:read', 'applications:write'],
        anwExpiresAt: null,
        anwName: 'Browser extension (Chrome)',
      }),
    )

  /** A connected panel beside the test form, the form being the tab the member is on. */
  h.setUp = async ({ api = platform(), panelSize } = {}) => {
    await h.context.unroute('**/*').catch(() => {})
    await h.context.route(`${API}/**`, (r) => api.handle(r))
    await h.connected()
    const panel = await h.context.newPage()
    if (panelSize) await panel.setViewportSize(panelSize)
    const errors = []
    panel.on('pageerror', (e) => errors.push(e.message))
    await panel.goto(h.panelUrl())
    await expect(panel.locator('#proposal')).toHaveValue(PROPOSAL)
    const page = await h.context.newPage()
    await page.goto(FORM_URL)
    await page.frameLocator('#plan_ifr').locator('body[contenteditable]').waitFor({ state: 'attached' })
    await page.bringToFront()
    return { api, panel, page, errors }
  }

  return h
}
