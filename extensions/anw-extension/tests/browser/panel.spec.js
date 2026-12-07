// The real side panel, end to end, against a stand-in platform: the member reads a step, adds it,
// fills it, presses Next, and does it again. Every call the panel makes goes through
// `chrome.scripting` and `fetch` exactly as it does for a member; only the platform is replaced
// (`context.route`). The funder's form is served from the one host the extension may read without
// asking, so no permission prompt appears.
import { expect, test } from '@playwright/test'
import { extensionHarness, ready } from './harness.js'
import { FORM, PROPOSAL, platform } from './platform.js'

const h = extensionHarness()
const { inExtension, setUp } = h

test('works through both steps, then does it all again without going stale', async () => {
  const { api, panel, page, errors } = await setUp()

  for (let round = 1; round <= 3; round++) {
    // Step 1
    if (round > 1) {
      await page.reload()
      await page.frameLocator('#plan_ifr').locator('body[contenteditable]').waitFor({ state: 'attached' })
      await page.bringToFront()
    }
    await panel.locator('#read').click()
    await ready(panel.locator('#read'))
    await expect(panel.locator('#form-error')).toHaveText('')
    await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
    if (round === 1) {
      await panel.locator('#add-step').click()
      await expect(panel.locator('#read-result')).toContainText('Added 3 questions')
      // Once a step is in, filling it in is what comes next: that button is the blue one now.
      await expect(panel.locator('#fill')).toHaveClass(/primary/)
      await expect(panel.locator('#read')).not.toHaveClass(/primary/)
    } else {
      // Read again: everything is already in, nothing is offered twice.
      await expect(panel.locator('#read-result input[type="checkbox"]:checked')).toHaveCount(0)
    }
    await panel.locator('#fill').click()
    await ready(panel.locator('#fill'))
    await expect(panel.locator('#form-error')).toHaveText('')
    await expect(panel.locator('#fill-result')).toContainText('Filled in')
    await expect(page.locator('#org_name')).toHaveValue('Example Water Trust')

    // The member answers the rest of step 1 and presses Next.
    await page.locator('#country').selectOption('gh')
    await page.locator('[role="radio"]', { hasText: 'Social enterprise' }).click()
    await page.locator('#next').click()
    await expect(page.locator('#step-2')).toBeVisible()

    // Step 2. What was filled on step 1 no longer shows, and reading is what comes next again.
    await expect(panel.locator('#read')).toHaveClass(/primary/)
    await panel.locator('#read').click()
    await ready(panel.locator('#read'))
    await expect(panel.locator('#fill-result')).toBeEmpty()
    await expect(panel.locator('#form-error')).toHaveText('')
    await expect(panel.locator('#read-result')).toContainText('4 fields on this step.')
    if (round === 1) {
      await panel.locator('#add-step').click()
      await expect(panel.locator('#read-result')).toContainText('Added 4 questions')
    }
    await panel.locator('#fill').click()
    await ready(panel.locator('#fill'))
    await expect(panel.locator('#form-error')).toHaveText('')
    await expect(page.locator('#summary')).toContainText('We bring clean water.')
    expect(await page.evaluate(() => window.submitted)).toBe(false)
  }

  expect(api.questions.map((q) => q.title)).toEqual([
    'Organisation name',
    'Country',
    'Organisation type',
    'Project summary',
    'Work plan',
    'CV of the project lead',
    'I confirm the information is correct',
  ])
  expect(errors).toEqual([])
  await page.close()
  await panel.close()
})

test('a platform that never answers gives the panel back, and the next try works', async () => {
  const { api, panel, page, errors } = await setUp()
  await panel.evaluate(() => {
    globalThis.__anwRequestTimeoutMs = 1500
  })
  api.hangNext()
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toContainText('did not answer')
  // Nothing from an earlier read stands beside the error.
  await expect(panel.locator('#read-result')).toBeEmpty()
  // Second try: works.
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  expect(errors).toEqual([])
  await page.close()
  await panel.close()
})

test('the tabs are tabs to a screen reader and to the keyboard', async () => {
  const { panel, page } = await setUp()
  await expect(panel.getByRole('tab', { name: 'Funder’s form' })).toHaveAttribute('aria-selected', 'true')
  await panel.getByRole('tab', { name: 'Funder’s form' }).focus()
  await panel.keyboard.press('ArrowRight')
  await expect(panel.getByRole('tab', { name: 'Settings' })).toBeFocused()
  await expect(panel.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.locator('#view-settings')).toBeVisible()
  await expect(panel.locator('#settings-end')).toContainText('“Browser extension (Chrome)”')
  await panel.keyboard.press('ArrowLeft')
  await expect(panel.locator('#view-form')).toBeVisible()
  await page.close()
  await panel.close()
})

test('after a read, only adding it is offered as the next thing to do', async () => {
  const { panel, page } = await setUp()
  await panel.locator('#read').click()
  await panel.locator('#add-step').waitFor()
  await expect(panel.locator('#add-step')).toHaveClass(/primary/)
  await expect(panel.locator('#read')).not.toHaveClass(/primary/)
  await expect(panel.locator('#fill')).not.toHaveClass(/primary/)
  await page.close()
  await panel.close()
})

test('a page the member moved on from forgets the step it read', async () => {
  const { panel, page } = await setUp()
  await panel.locator('#read').click()
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  // A reload (or the funder's Next on a site that loads a new page) starts a new step.
  await page.reload()
  await expect(panel.locator('#read-result')).toBeEmpty()
  await page.close()
  await panel.close()
})

test('a step the funder swapped in place is never added as the one read', async () => {
  const { api, panel, page } = await setUp()
  await panel.locator('#read').click()
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  // The member answers step 1 and presses the funder's Next, which shows step 2 with no page load.
  await page.locator('#org_name').fill('Example Water Trust')
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'Social enterprise' }).click()
  // A step swapped with no click the reader could see (a timer, a script): only Add's own check is left.
  await page.evaluate(() => {
    document.getElementById('step-1').classList.remove('on')
    document.getElementById('step-2').classList.add('on')
  })
  await expect(page.locator('#step-2')).toBeVisible()
  await panel.locator('#add-step').click()
  await expect(panel.locator('#form-error')).toContainText('another step now')
  await expect(panel.locator('#read-result')).toBeEmpty()
  expect(api.questions).toEqual([])
  await page.close()
  await panel.close()
})

test('the funder\'s own Next, swapping the step in place, clears what the panel read and filled', async () => {
  const { panel, page } = await setUp()
  await panel.locator('#read').click()
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result')).toContainText('Added 3 questions')
  await panel.locator('#fill').click()
  await expect(panel.locator('#fill-result')).toContainText('Filled in')
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'Social enterprise' }).click()
  // Answering on the same step changes no label: nothing is forgotten.
  await page.waitForTimeout(800)
  await expect(panel.locator('#fill-result')).toContainText('Filled in')
  await page.locator('#next').click()
  await expect(page.locator('#step-2')).toBeVisible()
  await expect(panel.locator('#read-result')).toBeEmpty()
  await expect(panel.locator('#fill-result')).toBeEmpty()
  await expect(panel.locator('#read')).toHaveClass(/primary/)
  await page.close()
  await panel.close()
})

test('typing between reading and adding is still the same step', async () => {
  const { api, panel, page } = await setUp()
  await panel.locator('#read').click()
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  await page.locator('#org_name').fill('Example Water Trust')
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result')).toContainText('Added 3 questions')
  expect(api.questions).toHaveLength(3)
  await page.close()
  await panel.close()
})

test('a form that cannot be read says so, never "No questions yet"', async () => {
  const api = platform()
  api.refuse(`GET /v1/workspaces/${PROPOSAL}/form`, 404)
  const { panel, page } = await setUp({ api })
  await expect(panel.locator('#form-error')).toContainText('no longer exists')
  await expect(panel.locator('#proposal-meta')).not.toContainText('No questions yet')
  await page.close()
  await panel.close()
})

test('an ended connection goes back to Connect, wherever it is noticed', async () => {
  const { api, panel, page } = await setUp()
  await panel.evaluate(() => {
    globalThis.__anwRelistMs = 0
  })
  api.refuse('GET /v1/applications', 401)
  // Coming back to the tab reads the list again: the platform says the token has ended.
  await panel.bringToFront()
  await page.bringToFront()
  await expect(panel.locator('#view-connect')).toBeVisible()
  await expect(panel.locator('#connect-status')).toContainText('Connect again')
  expect(await h.inExtension(() => chrome.storage.local.get('anwToken'))).toEqual({})
  await page.close()
  await panel.close()
})

test('a partner\'s Read stays off after another button was used', async () => {
  const { panel, page } = await setUp({ api: platform({ isLead: false }) })
  await expect(panel.locator('#proposal-meta')).toContainText('only the lead brings in questions')
  await expect(panel.locator('#read')).toBeDisabled()
  await panel.locator('#fill').click()
  await ready(panel.locator('#fill'))
  await expect(panel.locator('#read')).toBeDisabled()
  await page.close()
  await panel.close()
})

test('flicking through tabs reads the proposal list once, not on every switch', async () => {
  const { api, panel, page } = await setUp()
  const other = await h.context.newPage()
  const before = api.calls.filter((c) => c === 'GET /v1/applications').length
  for (let i = 0; i < 6; i++) {
    await other.bringToFront()
    await page.bringToFront()
  }
  await panel.locator('#read').click()
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  expect(api.calls.filter((c) => c === 'GET /v1/applications').length - before).toBeLessThanOrEqual(1)
  await other.close()
  await page.close()
  await panel.close()
})

test('reading again after the extension worker was stopped still works', async () => {
  const { panel, page } = await setUp()
  const cdp = await h.context.newCDPSession(page)
  await cdp.send('ServiceWorker.enable').catch(() => {})
  await cdp.send('ServiceWorker.stopAllWorkers').catch(() => {})
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  await page.close()
  await panel.close()
})

test('the connect page hands over a token only with the code the panel stored', async () => {
  await inExtension(async () => {
    await chrome.storage.local.clear()
    await chrome.storage.local.set({ anwEnv: 'production' })
    await chrome.storage.session.set({ anwPendingConnect: { nonce: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', at: Date.now() } })
  })
  // The platform's connect page, as far as the relay can tell: same address, same messages.
  await h.context.unroute('**/*').catch(() => {})
  await h.context.route('https://actionnetwork.world/a/connect/extension*', (r) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Connect</title><p>Connect</p>' }),
  )
  const page = await h.context.newPage()
  await page.goto('https://actionnetwork.world/a/connect/extension?nonce=x&browser=Chrome')
  const handOver = (nonce) =>
    page.evaluate(
      (nonce) =>
        new Promise((resolve) => {
          const done = (e) => {
            if (e.data?.source === 'anw-extension' && e.data.type === 'connected') {
              window.removeEventListener('message', done)
              resolve(e.data)
            }
          }
          window.addEventListener('message', done)
          window.postMessage(
            { source: 'anw-connect-page', type: 'token', nonce, token: 'anw_handed_over', scopes: ['applications:read', 'applications:write'], expiresAt: null, name: 'Browser extension (Chrome)' },
            location.origin,
          )
        }),
      nonce,
    )
  const ready = await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.addEventListener('message', (e) => e.data?.source === 'anw-extension' && e.data.type === 'ready' && resolve(e.data))
        window.postMessage({ source: 'anw-connect-page', type: 'hello' }, location.origin)
      }),
  )
  expect(ready.version).toBe('0.2.0')

  const forged = await handOver('11111111-1111-4111-8111-111111111111')
  expect(forged.ok).toBe(false)
  expect(await inExtension(() => chrome.storage.local.get('anwToken'))).toEqual({})

  const real = await handOver('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
  expect(real).toMatchObject({ ok: true, error: null })
  expect(await inExtension(() => chrome.storage.local.get('anwToken'))).toEqual({ anwToken: 'anw_handed_over' })
  // The code is used up: the same hand-over again is refused.
  expect((await handOver('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')).ok).toBe(false)
  await page.close()
})

test('the organization\'s details: the rules place what they can, the platform names the rest, nothing else is asked', async () => {
  // Made-up details on a made-up form. "Registration number" is placed by the rules; the second
  // label is one no rule knows, so only it goes to the platform's fallback (labels only).
  const ONLINE = 'Where can people read about you online?'
  const BANK = 'Bank account (IBAN)'
  const form = FORM.replace(
    '<button type="button" id="next" disabled>Next</button>',
    `<div class="form-group"><label for="reg">Registration number</label><input id="reg" /></div>
        <div class="form-group"><label for="online">${ONLINE}</label><input id="online" /></div>
        <div class="form-group"><label for="iban">${BANK}</label><input id="iban" /></div>
        <button type="button" id="next" disabled>Next</button>`,
  )
  const api = platform({
    form,
    details: {
      titles: ['Registration number', ONLINE, BANK],
      record: { name: 'Example Water Trust', registrationNumber: 'EX-12345', website: 'https://example.org', identifiers: [] },
      keys: (labels) => labels.map((l) => (l === ONLINE ? 'website' : 'none')),
    },
  })
  const { panel, page, errors } = await setUp({ api })

  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#read-result')).toContainText('6 fields on this step.')
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result')).toContainText('Added 6 questions')

  await panel.locator('#fill').click()
  await ready(panel.locator('#fill'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(page.locator('#org_name')).toHaveValue('Example Water Trust')
  await expect(page.locator('#reg')).toHaveValue('EX-12345')
  await expect(page.locator('#online')).toHaveValue('https://example.org')
  // Bank details are never filled, and never sent to be classified.
  await expect(page.locator('#iban')).toHaveValue('')
  expect(api.classified).toEqual([ONLINE])
  expect(await page.evaluate(() => window.submitted)).toBe(false)
  expect(errors).toEqual([])
  await page.close()
  await panel.close()
})

test('the Curation tab follows the build: shown to a curator in the full build, never in the store build', async () => {
  await h.inExtension(() =>
    chrome.storage.local.set({
      anwEnv: 'production',
      anwToken: 'anw_test_token',
      anwScopes: ['applications:read', 'applications:write', 'opportunities:submit'],
      anwExpiresAt: null,
      anwName: 'Browser extension (Chrome)',
    }),
  )
  const panel = await h.context.newPage()
  await panel.goto(h.panelUrl())
  await expect(panel.locator('#tabs')).toBeVisible()
  const built = await panel.evaluate(() => chrome.runtime.getManifest().permissions.includes('contextMenus'))
  expect(built).toBe(!process.env.ANW_EXT_DIR?.includes('/store/'))
  if (built) await expect(panel.locator('#tab-curate')).toBeVisible()
  else await expect(panel.locator('#tab-curate')).toBeHidden()
  await panel.close()
})
