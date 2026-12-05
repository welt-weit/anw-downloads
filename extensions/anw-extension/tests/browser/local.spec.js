// The whole chain against a LOCAL copy of the platform (anw-api on :9085, anw-portal on :8086):
// connect through the portal's real sign-in and Allow page, start a proposal, then read, add and
// fill a two-step form against the real API, and check what the platform stored. Nothing is stood
// in for, except the funder: the test form is served from a small local server.
//
//   ANW_E2E_EMAIL=… ANW_E2E_PASSWORD=… yarn test:local
//
// The account must be an admin of an organization that may start proposals (the portal's E2E
// account after `yarn fixtures:restore` in anw-api). Credentials come from the environment only.
// The run deletes the proposal it started and revokes the token it was given.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test } from '@playwright/test'
import { FORM } from './platform.js'

const KINDS = readFileSync(new URL('../fixtures/kinds.html', import.meta.url), 'utf8')

const EMAIL = process.env.ANW_E2E_EMAIL
const PASSWORD = process.env.ANW_E2E_PASSWORD
const API = 'http://localhost:9085'
const PORTAL = 'http://localhost:8086'

test.skip(!EMAIL || !PASSWORD, 'Set ANW_E2E_EMAIL and ANW_E2E_PASSWORD (a local account) to run it.')
test.describe.configure({ mode: 'serial' })

const ready = (button) => expect(button).toBeEnabled({ timeout: 30_000 })
let context
let server
let formUrl
let panel
let page
let proposalId = null
let tokenName = null

/**
 * The extension, copied so the copy may reach the local platform and the local funder without a
 * permission prompt (a test cannot click one). The real manifest is not touched.
 */
function extensionCopy() {
  const src = fileURLToPath(new URL('../..', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'anw-ext-local-'))
  cpSync(src, dir, { recursive: true, filter: (p) => !/\/(node_modules|tests|store|test-results|dist)(\/|$)/.test(p.slice(src.length - 1)) })
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  manifest.host_permissions = [...manifest.host_permissions, 'http://localhost/*', 'http://127.0.0.1/*']
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  return dir
}

/** One proposal route as the member, with the token the extension was given. */
async function call(method, path, body) {
  const { anwToken } = await panel.evaluate(() => chrome.storage.local.get('anwToken'))
  const res = await fetch(`${API}/v1/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${anwToken}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'call_proposal_api', arguments: { method, path, raw: true, ...(body ? { body } : {}) } },
    }),
  })
  expect(res.status).toBe(200)
  const rpc = await res.json()
  const out = JSON.parse(rpc.result.content[0].text)
  expect(out.status, `${method} ${path}: ${JSON.stringify(out.body)}`).toBeLessThan(300)
  return out.body
}

test.beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(req.url === '/kinds' ? KINDS : FORM)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  formUrl = `http://127.0.0.1:${server.address().port}/apply`
  const ext = extensionCopy()
  context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'anw-ext-profile-')), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  panel = await context.newPage()
  await panel.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`)
})

test.afterAll(async () => {
  // Leave the local platform as it was: the proposal, then the token.
  if (proposalId) await call('DELETE', `/v1/applications/${proposalId}`).catch((e) => console.warn('cleanup:', e.message))
  if (tokenName && page) {
    const list = await page.request.get(`${PORTAL}/api/v1/users/me/access-tokens`)
    const tokens = (await list.json().catch(() => ({})))?.items ?? (await list.json().catch(() => []))
    for (const t of Array.isArray(tokens) ? tokens : [])
      if (t.name === tokenName && !t.revokedAt) await page.request.delete(`${PORTAL}/api/v1/users/me/access-tokens/${t.id}`)
  }
  await context?.close()
  server?.close()
})

test('connects through the portal: sign in, Allow, and the panel is connected', async () => {
  await panel.getByText('For developers').click()
  await panel.locator('input[name="env"][value="local"]').check()
  await expect(panel.locator('#env-badge')).toBeVisible()
  const opened = context.waitForEvent('page')
  await panel.locator('#connect').click()
  page = await opened
  await page.waitForURL(/\/protocol\/openid-connect\/auth/, { timeout: 30_000 })
  await page.locator('#username').fill(EMAIL)
  await page.locator('#kc-login').click()
  await page.locator('#password').fill(PASSWORD)
  await page.locator('#kc-login').click()
  await page.waitForURL(/localhost:8086\/a\/connect\/extension/, { timeout: 30_000 })
  await page.getByTestId('extension-connect-allow').click()
  await expect(page.getByTestId('extension-connect-done')).toBeVisible({ timeout: 15_000 })
  await expect(panel.locator('#view-form')).toBeVisible({ timeout: 15_000 })
  const stored = await panel.evaluate(() => chrome.storage.local.get(['anwScopes', 'anwName']))
  expect(stored.anwScopes).toContain('applications:write')
  tokenName = stored.anwName
})

test('reads, adds and fills a two-step form against the real API', async () => {
  const orgs = await call('GET', '/v1/applications/startable-orgs')
  const org = (orgs.items ?? orgs.organizations ?? orgs)[0]
  expect(org, 'the account can start a proposal for an organization').toBeTruthy()
  const title = `Extension E2E ${new Date().toISOString()}`
  const ws = await call('POST', `/v1/organizations/${org.id ?? org.orgId}/applications`, {
    call: { title: 'Example Foundation small grants' },
    title,
    withForm: true,
  })
  proposalId = ws.id
  // The panel finds the new proposal when the list is read again.
  await panel.reload()
  await expect(panel.locator(`#proposal option[value="${proposalId}"]`)).toHaveCount(1)
  await panel.locator('#proposal').selectOption(proposalId)
  await expect(panel.locator('#proposal-meta')).toContainText('No questions yet')

  await page.goto(formUrl)
  await page.frameLocator('#plan_ifr').locator('body[contenteditable]').waitFor({ state: 'attached' })
  await page.bringToFront()

  // Step 1, read by the platform's real reader and added for real.
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(panel.locator('#read-result')).toContainText('3 fields on this step.')
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result')).toContainText('Added 3 questions')
  let form = await call('GET', `/v1/workspaces/${proposalId}/form`)
  expect(form.questions.map((q) => q.title)).toEqual(['Organisation name', 'Country', 'Organisation type'])
  expect(form.questions[0].funderField?.locate).toMatchObject({ id: 'org_name' })

  // Nothing is answered yet: filling says so and touches nothing.
  await panel.locator('#fill').click()
  await ready(panel.locator('#fill'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(panel.locator('#fill-result')).toContainText('No answer to fill in yet')
  await expect(page.locator('#org_name')).toHaveValue('')

  // The member answers step 1 and presses the funder's Next: the panel forgets step 1.
  await page.locator('#org_name').fill('Example Water Trust')
  await page.locator('#country').selectOption('gh')
  await page.locator('[role="radio"]', { hasText: 'NGO' }).click()
  await page.locator('#next').click()
  await expect(page.locator('#step-2')).toBeVisible()
  await expect(panel.locator('#fill-result')).toBeEmpty()

  // Step 2: the upload goes to Deliveries, the rest are questions.
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await expect(panel.locator('#read-result')).toContainText('4 fields on this step.')
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result .tag.ok')).toBeVisible()
  await panel.locator('#last-step').click()
  await ready(panel.locator('#last-step'))
  await expect(panel.locator('#form-error')).toHaveText('')
  form = await call('GET', `/v1/workspaces/${proposalId}/form`)
  expect(form.form.formSteps).toMatchObject({ read: 2, total: 2 })
  expect(form.questions.map((q) => q.title)).toEqual(
    expect.arrayContaining(['Organisation name', 'Project summary', 'Work plan']),
  )
  expect(page.url()).toBe(formUrl)
  expect(await page.evaluate(() => window.submitted)).toBe(false)
})

test('every kind of field: read with its kind and options, answered, and filled into the right control', async () => {
  const kindsUrl = formUrl.replace('/apply', '/kinds')
  await page.goto(kindsUrl)
  await page.bringToFront()
  await panel.locator('#read').click()
  await ready(panel.locator('#read'))
  await expect(panel.locator('#form-error')).toHaveText('')
  await panel.locator('#add-step').click()
  await expect(panel.locator('#read-result .tag.ok')).toBeVisible()

  const form = await call('GET', `/v1/workspaces/${proposalId}/form`)
  // The two-step form before shares labels with this one ("Organisation name", "Country"): reading
  // this page re-links those questions to its fields rather than adding them twice.
  const q = (title) => form.questions.find((x) => x.title === title)
  // Each control kind is read as the answer type that fits it; email and phone are the applicant's
  // own details, typed from the organization's record — a portal item by design (AD-48), no answer.
  expect(q('Country')?.answerType).toBe('choice')
  expect(q('Working languages')?.funderField?.options).toEqual(['English', 'French', 'Swahili'])
  expect(q('Working languages')?.funderField?.multiple).toBe(true)
  expect(q('Themes')?.funderField?.multiple).toBe(true)
  expect(q('Legal form')?.answerType).toBe('choice')
  for (const t of ['Contact email', 'Phone']) expect(q(t)?.answerType).toBe('portal')

  // Answer every question the way a member would type it.
  const doc = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const answers = {
    'Organisation name': { content: doc('Example Water Trust') },
    Country: { value: { selected: ['Ghana'] } },
    'Working languages': { value: { selected: ['English', 'Swahili'] } },
    'Legal form': { value: { selected: ['Foundation'] } },
    Themes: { value: { selected: ['Water', 'Education'] } },
    'Project summary': { content: doc('We bring clean water.') },
    'Start date': { content: doc('1 March 2027') },
    'Requested amount (EUR)': { content: doc('€25,000') },
    'Contact email': { content: doc('info@example.org') },
    Website: { content: doc('example.org') },
    Phone: { content: doc('+233 20 000 0000') },
  }
  const saved = {}
  for (const [title, body] of Object.entries(answers)) {
    const question = q(title)
    if (!question) {
      saved[title] = 'NO QUESTION'
      continue
    }
    const row = (question.answers ?? []).find((a) => a.kind === 'answer')
    if (!row) {
      saved[title] = `NO ANSWER ROW (${question.answerType})`
      continue
    }
    try {
      await call('PUT', `/v1/workspaces/${proposalId}/form/answers/${row.id}`, { ...body, expectedUpdatedAt: row.updatedAt })
      saved[title] = 'saved'
    } catch (e) {
      saved[title] = `REFUSED ${e.message.slice(0, 160)}`
    }
  }
  expect(saved).toEqual({
    ...Object.fromEntries(Object.keys(answers).map((t) => [t, 'saved'])),
    'Contact email': 'NO ANSWER ROW (portal)',
    Phone: 'NO ANSWER ROW (portal)',
  })

  await panel.locator('#include-not-done').check()
  await panel.locator('#fill').click()
  await ready(panel.locator('#fill'))
  const onPage = await page.evaluate(() => ({
    name: document.getElementById('name').value,
    country: document.getElementById('country').value,
    languages: [...document.getElementById('languages').selectedOptions].map((o) => o.value),
    legal: document.querySelector('input[name="legal"]:checked')?.value ?? null,
    themes: [...document.querySelectorAll('input[name="themes"]:checked')].map((i) => i.value),
    summary: document.getElementById('summary').value,
    start: document.getElementById('start').value,
    amount: document.getElementById('amount').value,
    email: document.getElementById('email').value,
    web: document.getElementById('web').value,
    phone: document.getElementById('phone').value,
    confirm: document.getElementById('confirm').checked,
  }))
  // A date and an amount land in the format their fields take (they were silently dropped before).
  expect(onPage).toEqual({
    name: 'Example Water Trust',
    country: 'gh',
    languages: ['en', 'sw'],
    legal: 'foundation',
    themes: ['water', 'education'],
    summary: 'We bring clean water.',
    start: '2027-03-01',
    amount: '25000',
    email: '',
    web: 'example.org',
    phone: '',
    confirm: false,
  })
})
