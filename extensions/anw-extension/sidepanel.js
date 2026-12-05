// Action Network Worldwide — the side panel: where the member works through a funder's form.
import {
  ApiError,
  canCurate,
  canWorkOnForms,
  ENVIRONMENTS,
  fillPlan,
  getApplicantDetails,
  placeUnknownDetails,
  isDetailsQuestion,
  forgetConnection,
  getConnection,
  getEnv,
  getForm,
  importStep,
  listProposals,
  readStep,
  setFormSteps,
  submitCuration,
  urls,
} from './api.js'
import {
  groupFillResults,
  mergeFillResults,
  mergeSnapshots,
  nextFormSteps,
  rowsFromRead,
  stepLabel,
  stepNumber,
  stepSignature,
} from './form-steps.js'

const $ = (id) => document.getElementById(id)
const state = { conn: null, proposals: [], form: null, read: null, filledTabId: null, listedAt: 0 }

const KIND_LABEL = {
  text: 'written',
  short: 'short text',
  choice: 'choice',
  upload: 'upload',
  table: 'table',
  details: 'details',
  portal: 'in the funder’s form',
}

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat()) if (c != null) n.append(c)
  return n
}

/**
 * Shows an error next to what it is about: under the button that failed, or under the proposal
 * picker when there is none. One element, moved, so the member never reads an old error far away.
 */
function showError(message, near) {
  const e = $('form-error')
  if (near?.closest('.card')) near.after(e)
  else if (message) $('proposal-meta').after(e)
  e.textContent = message ?? ''
}

/** A failed call: an ended connection goes back to Connect; anything else is said where it happened. */
async function failed(err, near) {
  if (err instanceof ApiError && err.status === 401) {
    await forgetConnection()
    await render()
    $('connect-status').textContent = err.message
    return
  }
  showError(err?.message ?? String(err), near)
}

async function busy(button, work) {
  button.disabled = true
  showError('')
  try {
    await work()
  } catch (err) {
    await failed(err, button)
  } finally {
    // A button the proposal locks (Read, for a partner) stays locked after it was used.
    button.disabled = button.dataset.locked === 'true'
  }
}

// ── The funder's page ──

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  return tab ?? null
}

/** Access to the funder's site, asked for once per site — never to every site. */
async function siteAccess(tab) {
  let origin
  try {
    origin = new URL(tab?.url ?? '').origin
  } catch {
    origin = null
  }
  if (!origin || !/^https?:/.test(origin)) {
    throw new Error('Open the funder’s form in this tab first.')
  }
  const { portal } = await urls()
  if (origin === portal) throw new Error('This is Action Network Worldwide itself. Open the funder’s form in this tab.')
  const want = { origins: [`${origin}/*`] }
  if (!(await chrome.permissions.contains(want)) && !(await chrome.permissions.request(want))) {
    throw new Error(`The extension needs your permission to read ${new URL(origin).host}.`)
  }
  return origin
}

/** A page that never lets the agent run (a frame stuck loading, a busy script) must not hold the panel. */
const PAGE_TIMEOUT_MS = 20_000

function within(promise, ms, message) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** Runs the agent in every frame of the tab the extension may read. */
async function inFrames(tabId, func, args) {
  const run = async () => {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['form-agent.js'] })
    const runs = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args })
    return runs.map((r) => r.result).filter(Boolean)
  }
  return within(run(), globalThis.__anwPageTimeoutMs ?? PAGE_TIMEOUT_MS, 'The page did not respond. Wait until it has finished loading, or reload it, and try again.')
}

// A frame its parent can see into (same origin) is read and filled by the parent, which walks into
// it: answering for it here too would draw its fields twice. `frameElement` is null exactly when
// the parent cannot see in.

function frameSnapshot() {
  if (window !== window.top && window.frameElement) return null
  const top = window === window.top
  const key = top ? '' : `@${location.origin}${location.pathname}`
  const snap = globalThis.__anwFormAgent.snapshot(key)
  return { ...snap, top }
}

function frameFill(plan, opts) {
  if (window !== window.top && window.frameElement) return null
  const key = window === window.top ? '' : `@${location.origin}${location.pathname}`
  return globalThis.__anwFormAgent.fill(plan, key, opts)
}

// ── Proposals ──

async function loadProposals() {
  state.listedAt = Date.now()
  state.proposals = await listProposals()
  const sel = $('proposal')
  sel.replaceChildren(
    ...(state.proposals.length
      ? state.proposals.map((p) => el('option', { value: p.workspaceId }, p.title || p.callTitle || 'Untitled proposal'))
      : [el('option', { value: '' }, 'No proposals yet')]),
  )
  const current = $('proposal').value
  const tab = await activeTab()
  const host = (() => {
    try {
      return new URL(tab?.url ?? '').host
    } catch {
      return ''
    }
  })()
  const { anwProposalBySite = {}, anwLastProposal } = await chrome.storage.local.get(['anwProposalBySite', 'anwLastProposal'])
  // The site's proposal, else the one already chosen (the list is read again on every tab switch), else the last.
  const pick = [anwProposalBySite[host], current, anwLastProposal].find((id) => state.proposals.some((p) => p.workspaceId === id))
  if (pick) sel.value = pick
  // The same proposal as before keeps what was read: a tab switch must not wipe a read in progress.
  if (sel.value === current && state.form) await refreshForm()
  else await onProposalChange()
}

async function onProposalChange() {
  const id = $('proposal').value
  state.read = null
  state.form = null
  $('read-result').replaceChildren()
  $('fill-result').replaceChildren()
  nextAction('read')
  if (!id) {
    $('proposal-meta').textContent = 'Start a proposal on the platform first: New proposal → Fill in the funder’s form.'
    lockRead(true)
    return
  }
  const tab = await activeTab()
  try {
    const host = new URL(tab?.url ?? '').host
    const { anwProposalBySite = {} } = await chrome.storage.local.get('anwProposalBySite')
    if (/^https?:/.test(tab?.url ?? '')) anwProposalBySite[host] = id
    await chrome.storage.local.set({ anwProposalBySite, anwLastProposal: id })
  } catch {
    /* no site to remember it for */
  }
  const { portal } = await urls()
  $('open-proposal').href = `${portal}/a/proposals/joint/${id}/form`
  await refreshForm()
}

async function refreshForm() {
  const id = $('proposal').value
  const p = state.proposals.find((x) => x.workspaceId === id)
  lockRead(!!p && !p.isLead)
  // A form that cannot be read is said so: "No questions yet" would be untrue, and a deleted
  // proposal or an ended connection must not look like an empty one.
  state.form = await getForm(id)
  const questions = state.form?.questions?.length ?? 0
  const steps = state.form?.form?.formSteps
  const bits = [questions ? `${questions} question${questions === 1 ? '' : 's'} so far` : 'No questions yet']
  if (steps?.read) bits.push(steps.total ? `step ${steps.read} of ${steps.total} brought in` : `${steps.read} step${steps.read === 1 ? '' : 's'} brought in`)
  if (p && !p.isLead) bits.push('only the lead brings in questions')
  $('proposal-meta').textContent = bits.join(' · ')
}

function lockRead(locked) {
  $('read').dataset.locked = String(locked)
  $('read').disabled = locked
}

// ── 1 · Read this step ──

async function readThisStep() {
  // What was read, added or filled belongs to the step before: none of it may stand under this read,
  // nor beside an error it ends in.
  state.read = null
  $('read-result').replaceChildren()
  $('fill-result').replaceChildren()
  nextAction('read')
  const id = $('proposal').value
  if (!id) throw new Error('Choose the proposal first.')
  const tab = await activeTab()
  await siteAccess(tab)
  const frames = await inFrames(tab.id, frameSnapshot)
  const snap = mergeSnapshots(frames)
  if (snap.counts.fields === 0) {
    throw new Error(
      snap.unreadFrames.length
        ? `The form sits in a part of the page from ${snap.unreadFrames.map((o) => new URL(o).host).join(', ')}. Open that address in its own tab and read it there.`
        : 'No fields found on this page. Open the step of the form you want to bring in.',
    )
  }
  const { questions } = await readStep(id, snap.html)
  const n = stepNumber(snap.step, state.form?.form?.formSteps)
  const label = stepLabel(n, snap.step)
  const rows = rowsFromRead(questions, label)
  const preview = await importStep(id, rows, { dryRun: true })
  state.read = { snap, rows, n, label, outcomes: preview.fields ?? [], tabId: tab.id, proposalId: id }
  renderRead()
}

function renderRead() {
  const { rows, outcomes, label, snap } = state.read
  const items = rows.map((row, i) => {
    const o = outcomes[i] ?? {}
    const isNew = o.outcome === 'added'
    const tag =
      o.outcome === 'existing'
        ? el('span', { class: 'tag' }, 'already in')
        : o.outcome === 'repeated'
          ? el('span', { class: 'tag' }, 'twice on this page')
          : o.landsAs === 'delivery'
            ? el('span', { class: 'tag warn' }, 'goes to Deliveries')
            : el('span', { class: 'tag' }, KIND_LABEL[row.kind ?? 'text'] ?? row.kind)
    return el(
      'li',
      {},
      el('input', { type: 'checkbox', 'data-i': i, checked: isNew, disabled: !isNew, 'aria-label': row.title }),
      el('span', {}, row.title, tag, row.required ? el('span', { class: 'tag warn' }, 'required') : null),
    )
  })
  const added = outcomes.filter((o) => o.outcome === 'added').length
  const labelInput = el('input', { type: 'text', id: 'step-label', value: label, 'aria-label': 'Name of this step' })
  const button = el('button', { type: 'button', class: 'primary', id: 'add-step' }, added ? `Add ${added} to the proposal` : 'Save this step')
  button.addEventListener('click', () => busy(button, addToProposal))
  nextAction(null)
  const notes = []
  if (snap.counts.uploads) notes.push(`${snap.counts.uploads} file upload${snap.counts.uploads === 1 ? '' : 's'} — added to Deliveries.`)
  if (snap.unreadFrames.length) notes.push(`Part of this page comes from ${snap.unreadFrames.map((o) => new URL(o).host).join(', ')} and was not read.`)
  $('read-result').replaceChildren(
    el('p', {}, `${rows.length} field${rows.length === 1 ? '' : 's'} on this step.`),
    el('label', { class: 'field' }, el('span', {}, 'This step is called'), labelInput),
    el('ul', { class: 'fields' }, items),
    ...notes.map((t) => el('p', { class: 'muted' }, t)),
    button,
  )
}

async function addToProposal() {
  const id = $('proposal').value
  const { rows, outcomes, n, snap, tabId, proposalId } = state.read
  if (id !== proposalId) throw new Error('This step was read for another proposal. Read it again.')
  // The funder's Next often swaps the step in place, with no page load the panel would see.
  const tab = await activeTab()
  const now = tab?.id === tabId ? mergeSnapshots(await inFrames(tabId, frameSnapshot)) : null
  if (!now || stepSignature(now) !== stepSignature(snap)) {
    state.read = null
    $('read-result').replaceChildren()
    nextAction('read')
    throw new Error('The page shows another step now. Read this step again.')
  }
  const label = $('step-label').value.trim() || state.read.label
  const picked = new Set(
    [...document.querySelectorAll('#read-result input[type="checkbox"][data-i]')]
      .filter((c) => c.checked)
      .map((c) => Number(c.getAttribute('data-i'))),
  )
  // Fields already in are sent too: the platform does not add them again, it notes where they are.
  const send = rows
    .map((r) => (r.step ? { ...r, step: label } : r))
    .filter((_, i) => picked.has(i) || outcomes[i]?.outcome === 'existing')
  if (send.length === 0) throw new Error('Nothing to add.')
  const result = await importStep(id, send, { formSteps: nextFormSteps(state.form?.form?.formSteps, n, snap.step) })
  state.read = null
  await refreshForm()
  const created = result.created ?? 0
  const deliveries = result.deliveries ?? 0
  $('read-result').replaceChildren(
    el(
      'p',
      { class: 'tag ok', role: 'status' },
      `Added ${created} question${created === 1 ? '' : 's'}${deliveries ? ` and ${deliveries} file${deliveries === 1 ? '' : 's'} to deliver` : ''}.`,
    ),
    el('p', { class: 'muted' }, 'Write the answers in the proposal, or fill in the ones you have below. Then go to the next step in the funder’s form.'),
  )
  nextAction('fill')
}

/** Only the button for what comes next is blue: reading a step, adding it (its own button), filling it in. */
function nextAction(which) {
  $('read').classList.toggle('primary', which === 'read')
  $('fill').classList.toggle('primary', which === 'fill')
}

// ── 2 · Fill in answers ──

async function fillThisStep() {
  const id = $('proposal').value
  if (!id) throw new Error('Choose the proposal first.')
  const tab = await activeTab()
  await siteAccess(tab)
  state.form = await getForm(id)
  // The organization's details only when the form asks for some: one call, never for nothing.
  const details = state.form?.questions?.some(isDetailsQuestion) ? await getApplicantDetails(id) : null
  // Labels the rules cannot place are named by the platform (labels only; best-effort).
  const plan = await placeUnknownDetails(
    id,
    fillPlan(state.form, { includeNotDone: $('include-not-done').checked, details }),
    details,
  )
  if (plan.length === 0) throw new Error('This proposal has no questions yet. Read the step first.')
  const perFrame = await inFrames(tab.id, frameFill, [plan, { replace: $('replace').checked }])
  state.filledTabId = tab.id
  const groups = groupFillResults(plan, mergeFillResults(perFrame))
  const section = (title, list, tagClass) =>
    list.length
      ? el(
          'div',
          { class: 'result-group' },
          el('h3', {}, `${title} (${list.length})`),
          el('ul', { class: 'fields' }, list.map((r) => el('li', {}, el('span', {}, r.title, r.note ? el('span', { class: 'note' }, r.note) : null)))),
        )
      : null
  const any = Object.values(groups).some((g) => g.length)
  $('fill-result').replaceChildren(
    any
      ? el('div', {}, [
          section('Filled in — check them on the page', groups.filled),
          section('Look at these', groups.check),
          section('Do these yourself', groups.byHand),
          section('Already filled in, left as they were', groups.kept),
          section('No answer to fill in yet', groups.notAnswered),
        ])
      : el('p', { class: 'muted' }, 'None of the proposal’s questions are on this step. Read the step first, or open the step its questions are on.'),
  )
  // Filled: the funder's own Next, then reading that step, comes next.
  nextAction('read')
  await refreshForm()
}

async function lastStep() {
  const id = $('proposal').value
  const read = state.form?.form?.formSteps?.read
  if (!id || !read) throw new Error('Read a step first.')
  await setFormSteps(id, { read, total: read })
  await refreshForm()
}

// ── Curation ──

async function useSelection() {
  const tab = await activeTab()
  await siteAccess(tab)
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.getSelection().toString() })
  $('curate-text').value = (result || '').trim()
  $('curate-url').textContent = tab.url
}

async function curateSend() {
  const tab = await activeTab()
  const sourceUrl = $('curate-url').textContent || tab?.url || ''
  if (!$('curate-text').value.trim()) throw new Error('Paste or select the text to send first.')
  if (!/^https?:/.test(sourceUrl)) throw new Error('Open the page the text comes from in this tab first.')
  await submitCuration({ text: $('curate-text').value.trim(), sourceUrl, note: $('curate-note').value.trim() })
  $('curate-status').textContent = 'Sent ✓'
  $('curate-text').value = ''
  $('curate-note').value = ''
}

// ── Connecting ──

async function startConnect() {
  const env = await getEnv()
  const { portal } = ENVIRONMENTS[env]
  if (env === 'local') {
    // A local copy of the platform: the connect page on localhost needs the relay registered.
    const pattern = `${portal}/a/connect/extension*`
    const want = { origins: [`${portal}/*`] }
    if (!(await chrome.permissions.contains(want)) && !(await chrome.permissions.request(want))) {
      throw new Error('Allow the extension on localhost to connect to a local copy.')
    }
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['anw-connect-local'] })
    if (!existing.length) {
      await chrome.scripting.registerContentScripts([
        { id: 'anw-connect-local', matches: [pattern], js: ['connect-relay.js'], runAt: 'document_start' },
      ])
    }
  }
  const nonce = crypto.randomUUID()
  await chrome.storage.session.set({ anwPendingConnect: { nonce, at: Date.now() } })
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome'
  await chrome.tabs.create({ url: `${portal}/a/connect/extension?nonce=${nonce}&browser=${browser}` })
  $('connect-status').textContent = 'Finish on the page that just opened, then come back here.'
}

// ── Rendering ──

function showTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === name))
    // One tab stop for the row; the arrow keys move between tabs (the ARIA tabs pattern).
    b.tabIndex = b.dataset.tab === name ? 0 : -1
  }
  for (const v of ['form', 'curate', 'settings']) $(`view-${v}`).hidden = v !== name
}

async function render() {
  state.conn = await getConnection()
  const env = await getEnv()
  $('env-badge').hidden = env !== 'local'
  $('version').textContent = `Version ${chrome.runtime.getManifest().version}`
  for (const r of document.querySelectorAll('input[name="env"]')) r.checked = r.value === env
  const forms = canWorkOnForms(state.conn)
  if (state.conn && !forms) {
    // A token pasted into the old Curator (before v0.2.0) has no scopes recorded and cannot work on
    // proposals: connect again.
    await forgetConnection()
    state.conn = null
  }
  if (!state.conn) {
    $('tabs').hidden = true
    for (const v of ['form', 'curate', 'settings']) $(`view-${v}`).hidden = true
    $('view-connect').hidden = false
    return
  }
  $('view-connect').hidden = true
  $('tabs').hidden = false
  $('tab-curate').hidden = !canCurate(state.conn)
  $('settings-connection').textContent = state.conn.expiresAt
    ? `Connected to your account until ${new Date(state.conn.expiresAt).toLocaleDateString(undefined, { dateStyle: 'long' })}.`
    : 'Connected to your account.'
  // Disconnecting only makes this browser forget the connection; the platform ends it.
  $('settings-end').textContent = `Disconnecting makes this browser forget it. To end it on the platform too, remove “${state.conn.name ?? 'Browser extension'}” under Settings → Integrations on Action Network Worldwide.`
  showTab('form')
  await loadProposals().catch((err) => failed(err))
}

// ── Wiring ──

$('connect').addEventListener('click', (e) => busy(e.currentTarget, startConnect).catch(() => {}))
$('proposal').addEventListener('change', () => onProposalChange().catch((err) => failed(err)))
$('read').addEventListener('click', (e) => busy(e.currentTarget, readThisStep))
$('fill').addEventListener('click', (e) => busy(e.currentTarget, fillThisStep))
$('last-step').addEventListener('click', (e) => busy(e.currentTarget, lastStep))
$('use-selection').addEventListener('click', (e) => busy(e.currentTarget, useSelection))
$('curate-send').addEventListener('click', async (e) => {
  const button = e.currentTarget
  button.disabled = true
  $('curate-status').textContent = ''
  try {
    await curateSend()
  } catch (err) {
    $('curate-status').textContent = err.message ?? String(err)
  } finally {
    button.disabled = false
  }
})
$('disconnect').addEventListener('click', async () => {
  await forgetConnection()
  await render()
})
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab))
$('tabs').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
  const tabs = [...document.querySelectorAll('#tabs button')].filter((b) => !b.hidden)
  const at = tabs.indexOf(document.activeElement)
  if (at < 0) return
  const next = tabs[(at + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
  showTab(next.dataset.tab)
  next.focus()
  e.preventDefault()
})
for (const r of document.querySelectorAll('input[name="env"]')) {
  r.addEventListener('change', async () => {
    await chrome.storage.local.set({ anwEnv: r.value })
    await forgetConnection()
    await render()
  })
}
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'anw:connected') render()
  // The form reader saw the page's fields change after a click: the funder's own Next, in place.
  const tabId = sender.tab?.id
  if (msg?.type === 'anw:step-changed' && tabId != null && (tabId === state.read?.tabId || tabId === state.filledTabId))
    forgetStep()
})
function forgetStep() {
  state.read = null
  state.filledTabId = null
  $('read-result').replaceChildren()
  $('fill-result').replaceChildren()
  nextAction('read')
}
// What the panel shows belongs to the page it read: another tab, or the same tab loading a new page
// (the funder's Next on many sites), is a new step. Adding an old read to it would add the wrong step.
// Coming back from another tab — often the platform, where a proposal was just started or deleted —
// reads the list again.
// At most once per RELIST_MS: flicking through tabs must not spend the platform's rate limit and
// end in "Too many requests", which would look like the panel had frozen.
const RELIST_MS = 15_000
chrome.tabs.onActivated.addListener(() => {
  if (!canWorkOnForms(state.conn)) return
  forgetStep()
  if (Date.now() - state.listedAt < (globalThis.__anwRelistMs ?? RELIST_MS)) return
  loadProposals().catch((err) => failed(err))
})
// A new page, or a new address in the same page (a single-page form's own Next), is a new step.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== 'loading' && !change.url) return
  if (tabId === state.read?.tabId || tabId === state.filledTabId) forgetStep()
})

render()
