import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, test } from '@playwright/test'
import { mergeFillResults, mergeSnapshots, rowsFromRead, stepLabel, stepNumber } from '../../form-steps.js'

const EXT = fileURLToPath(new URL('../..', import.meta.url))
const AGENT = fileURLToPath(new URL('../../form-agent.js', import.meta.url))
const FORM = readFileSync(new URL('../fixtures/form.html', import.meta.url), 'utf8')

let server
let base
let context

test.beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(FORM)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
  context = await chromium.launchPersistentContext(join(tmpdir(), `anw-ext-${process.pid}`), {
    channel: 'chromium',
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  })
})

test.afterAll(async () => {
  await context?.close()
  server?.close()
})

// What the side panel runs in each frame (sidepanel.js frameSnapshot / frameFill).
const inEveryFrame = async (page, fn, arg) => {
  const out = []
  for (const frame of page.frames()) {
    await frame.addScriptTag({ path: AGENT })
    out.push(await frame.evaluate(fn, arg))
  }
  return out.filter(Boolean)
}
const frameSnapshot = () => {
  if (window !== window.top && window.frameElement) return null
  const top = window === window.top
  return { ...globalThis.__anwFormAgent.snapshot(top ? '' : `@${location.origin}${location.pathname}`), top }
}
const frameFill = ([plan, opts]) => {
  if (window !== window.top && window.frameElement) return null
  const key = window === window.top ? '' : `@${location.origin}${location.pathname}`
  return globalThis.__anwFormAgent.fill(plan, key, opts)
}

const fieldsOf = (html) =>
  [...html.matchAll(/data-anw-locate="([^"]+)"/g)].map((m) =>
    JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')),
  )

test('the extension loads: its worker starts and the panel opens on "connect"', async () => {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  const errors = []
  const panel = await context.newPage()
  panel.on('pageerror', (e) => errors.push(e.message))
  await panel.goto(`chrome-extension://${id}/sidepanel.html`)
  await expect(panel.locator('#view-connect')).toBeVisible()
  await expect(panel.locator('#connect')).toHaveText('Connect to my account')
  expect(errors).toEqual([])
  await panel.close()
})

test('reads and fills a two-step form, one step at a time, and never submits it', async () => {
  const page = await context.newPage()
  await page.goto(base)
  await page.frameLocator('#plan_ifr').locator('body[contenteditable]').waitFor({ state: 'attached' })

  // Step 1: three fields; the Next button stays off until the required ones are filled.
  const one = mergeSnapshots(await inEveryFrame(page, frameSnapshot))
  expect(one.step).toMatchObject({ current: 1, total: 2 })
  expect(one.counts.fields).toBe(3)
  // A choice drawn as options carries its place on each option: one question, all the same.
  expect([...new Set(fieldsOf(one.html).map((l) => l.label))]).toEqual(['Organisation name', 'Country', 'Organisation type'])
  await expect(page.locator('#next')).toBeDisabled()

  const plan1 = [
    { questionId: 'a', title: 'Organisation name', locate: fieldsOf(one.html)[0], value: { text: 'Example Water Trust' } },
    { questionId: 'b', title: 'Country', value: { selected: ['Ghana'] } },
    { questionId: 'c', title: 'Organisation type', value: { selected: ['Social enterprise'] } },
    { questionId: 'd', title: 'Project summary', value: { text: 'Not on this step' } },
  ]
  const r1 = mergeFillResults(await inEveryFrame(page, frameFill, [plan1, {}]))
  expect(Object.fromEntries(Object.entries(r1).map(([k, v]) => [k, v.status]))).toEqual({
    a: 'filled',
    b: 'filled',
    c: 'filled',
    d: 'not-here',
  })
  await expect(page.locator('#org_name')).toHaveValue('Example Water Trust')
  await expect(page.locator('#country')).toHaveValue('gh')
  await expect(page.locator('[role="radio"]', { hasText: 'Social enterprise' })).toHaveAttribute('aria-checked', 'true')
  // The page's own checks saw the values, as if typed: Next is on. The agent did not press it.
  await expect(page.locator('#next')).toBeEnabled()
  await expect(page.locator('#step-1')).toBeVisible()

  // The member presses Next.
  await page.locator('#next').click()
  await expect(page.locator('#step-2')).toBeVisible()

  // Step 2: the rich editor, the editor in a frame (named by its field's label), an upload and a
  // confirmation box. Nothing from step 1 is read again.
  const two = mergeSnapshots(await inEveryFrame(page, frameSnapshot))
  expect(two.step).toMatchObject({ current: 2, total: 2 })
  const labels = fieldsOf(two.html).map((l) => l.label)
  expect(labels).toEqual(['Project summary', 'Work plan', 'CV of the project lead', 'I confirm the information is correct'])
  expect(fieldsOf(two.html)[1].frame).toBe('#plan_ifr')
  expect(two.html).toContain('data-maxwords="200"')
  expect(two.counts).toMatchObject({ fields: 4, uploads: 1, rich: 2 })
  expect(stepLabel(stepNumber(two.step, { read: 1 }), two.step)).toBe('Step 2')

  const plan2 = [
    { questionId: 's', title: 'Project summary', value: { text: 'We bring clean water.\n\nTo 4 villages.' } },
    { questionId: 'w', title: 'Work plan', locate: fieldsOf(two.html)[1], value: { text: 'Month 1: drill.' } },
    { questionId: 'cv', title: 'CV of the project lead', value: { text: 'x' } },
    { questionId: 'ok', title: 'I confirm the information is correct', value: { text: 'yes' } },
  ]
  const r2 = mergeFillResults(await inEveryFrame(page, frameFill, [plan2, {}]))
  expect(Object.fromEntries(Object.entries(r2).map(([k, v]) => [k, v.status]))).toEqual({
    s: 'filled',
    w: 'filled',
    cv: 'by-hand',
    ok: 'by-hand',
  })
  await expect(page.locator('#summary')).toContainText('We bring clean water.')
  await expect(page.locator('#summary')).toContainText('To 4 villages.')
  await expect(page.frameLocator('#plan_ifr').locator('body')).toHaveText('Month 1: drill.')
  await expect(page.locator('#confirm')).not.toBeChecked()
  expect(await page.evaluate(() => window.submitted)).toBe(false)

  // Filling again keeps what is there.
  const again = mergeFillResults(await inEveryFrame(page, frameFill, [plan2.slice(0, 2), {}]))
  expect(again.s.status).toBe('kept')
  expect(again.w.status).toBe('kept')
  await page.close()
})

const API = process.env.ANW_TEST_API
const TOKEN = process.env.ANW_TEST_TOKEN
const PROPOSAL = process.env.ANW_TEST_PROPOSAL

test('the platform reads the step the agent drew (local API)', async () => {
  test.skip(!API || !TOKEN || !PROPOSAL, 'Set ANW_TEST_API, ANW_TEST_TOKEN and ANW_TEST_PROPOSAL to run it.')
  const call = async (method, path, body) => {
    const res = await fetch(`${API}/v1/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'call_proposal_api', arguments: { method, path, body, raw: true } },
      }),
    })
    expect(res.status).toBe(200)
    const rpc = await res.json()
    expect(rpc.result?.isError ?? false).toBe(false)
    const out = JSON.parse(rpc.result.content[0].text)
    expect(out.status, JSON.stringify(out.body)).toBeLessThan(300)
    return out.body
  }
  const page = await context.newPage()
  await page.goto(base)
  const snap = mergeSnapshots(await inEveryFrame(page, frameSnapshot))
  const { questions } = await call('POST', `/v1/workspaces/${PROPOSAL}/form/questions/extract`, { html: snap.html })
  expect(questions.map((q) => q.title)).toEqual(['Organisation name', 'Country', 'Organisation type'])
  expect(questions[0]).toMatchObject({ kind: 'short', required: true, limitType: 'chars', limitValue: 80, part: 'Your organisation' })
  expect(questions[0].locate).toMatchObject({ id: 'org_name', label: 'Organisation name' })
  expect(questions[1]).toMatchObject({ kind: 'choice', options: ['Kenya', 'Ghana'] })
  // A dry run only: nothing is added to the proposal.
  const preview = await call('POST', `/v1/workspaces/${PROPOSAL}/form/questions/import`, {
    rows: rowsFromRead(questions, 'Step 1'),
    dryRun: true,
  })
  // `created` is what WOULD be added; the dry run says so and writes nothing.
  expect(preview.dryRun).toBe(true)
  expect(preview.fields).toHaveLength(3)
  expect(preview.fields.map((f) => f.outcome)).toEqual(['added', 'added', 'added'])
  const after = await call('GET', `/v1/workspaces/${PROPOSAL}/form`)
  expect(after.questions.filter((q) => q.title === 'Organisation name')).toHaveLength(0)
  await page.close()
})
