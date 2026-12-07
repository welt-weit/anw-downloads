// Action Network Worldwide — talking to the platform.
//
// Every proposal call goes through the platform's MCP endpoint (`call_proposal_api`), the same
// bridge AI assistants use: it runs the app's own routes as the member, with every permission and
// check they carry. The extension's token holds only the proposal scopes it was connected with.

export const ENVIRONMENTS = {
  production: { api: 'https://api.actionnetwork.world', portal: 'https://actionnetwork.world' },
  local: { api: 'http://localhost:9085', portal: 'http://localhost:8086' },
}

export async function getEnv() {
  const { anwEnv } = await chrome.storage.local.get('anwEnv')
  return ENVIRONMENTS[anwEnv] ? anwEnv : 'production'
}

export async function urls() {
  return ENVIRONMENTS[await getEnv()]
}

/** The connection: the token and what it may do. */
export async function getConnection() {
  const { anwToken, anwScopes, anwExpiresAt, anwName } = await chrome.storage.local.get([
    'anwToken',
    'anwScopes',
    'anwExpiresAt',
    'anwName',
  ])
  if (!anwToken) return null
  return { token: anwToken, scopes: anwScopes ?? null, expiresAt: anwExpiresAt ?? null, name: anwName ?? null }
}

export async function saveConnection({ token, scopes, expiresAt, name }) {
  await chrome.storage.local.set({ anwToken: token, anwScopes: scopes, anwExpiresAt: expiresAt ?? null, anwName: name ?? null })
}

export async function forgetConnection() {
  await chrome.storage.local.remove(['anwToken', 'anwScopes', 'anwExpiresAt', 'anwName'])
}

export const canWorkOnForms = (conn) => !!conn?.scopes?.includes('applications:write')
// The store build leaves curation out (one purpose per extension): its manifest drops the
// `contextMenus` permission, so the API is missing and curation stays off whatever the token allows.
export const curationBuilt = () => !!globalThis.chrome?.contextMenus
export const canCurate = (conn) => curationBuilt() && !!conn?.scopes?.some((s) => s.endsWith(':submit'))

export class ApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * How long a call may take before the panel gives up and hands the button back. A request that never
 * settles (a stalled network, a platform restarting) must never leave the panel waiting for good.
 * Reading a step may fall back to the platform's AI text reader, which is slower.
 */
const TIMEOUT_MS = 30_000
const SLOW_TIMEOUT_MS = 90_000
const timeoutMs = (slow) => globalThis.__anwRequestTimeoutMs ?? (slow ? SLOW_TIMEOUT_MS : TIMEOUT_MS)

/** `fetch` that gives up after `ms`, with a message the member can act on. */
async function fetchWithin(url, init, ms) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) })
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError')
      throw new ApiError('Action Network Worldwide did not answer in time. Try again.', { status: 0, code: 'TIMEOUT' })
    throw new ApiError(`Could not reach Action Network Worldwide (${err.message}).`)
  }
}

/** One proposal route, as the member. Returns the route's JSON body; throws ApiError otherwise. */
export async function proposalApi(method, path, { query, body, slow = false } = {}) {
  const conn = await getConnection()
  if (!conn) throw new ApiError('Not connected.', { status: 401 })
  const { api } = await urls()
  const args = { method, path, raw: true }
  if (query) args.query = query
  if (body !== undefined) args.body = body
  const res = await fetchWithin(
    `${api}/v1/mcp`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${conn.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: 'call_proposal_api', arguments: args },
      }),
    },
    timeoutMs(slow),
  )
  if (res.status === 401) throw new ApiError('The connection has ended. Connect again.', { status: 401 })
  if (res.status === 429) throw new ApiError('Too many requests just now — wait a minute and try again.', { status: 429 })
  if (!res.ok) throw new ApiError(`The platform answered ${res.status}.`, { status: res.status })
  const rpc = await res.json().catch(() => null)
  if (rpc?.error) throw new ApiError(rpc.error.message ?? 'The request failed.')
  const text = rpc?.result?.content?.[0]?.text ?? ''
  if (rpc?.result?.isError) throw new ApiError(text.replace(/^[A-Z_]+:\s*/, '') || 'The request failed.')
  let out
  try {
    out = JSON.parse(text)
  } catch {
    throw new ApiError('The platform sent an answer the extension cannot read.')
  }
  if (out.status >= 400) {
    const b = out.body ?? {}
    throw new ApiError(b.message ?? b.error ?? `Refused (${out.status}).`, { status: out.status, code: b.code ?? null })
  }
  return out.body
}

// ── Proposals ──

export async function listProposals() {
  const body = await proposalApi('GET', '/v1/applications')
  return (body?.items ?? []).filter((p) => p.outcome !== 'withdrawn')
}

export const getForm = (workspaceId) => proposalApi('GET', `/v1/workspaces/${workspaceId}/form`)

/**
 * The details of the organization the member acts for in this proposal (name, country,
 * registration, website, funder ids; the address and email only for someone who sees its
 * finances). Never bank details. Null when the member acts for no organization here.
 */
export async function getApplicantDetails(workspaceId) {
  try {
    return await proposalApi('GET', `/v1/workspaces/${workspaceId}/application/applicant-details`)
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    throw err
  }
}

export const readStep = (workspaceId, html) =>
  proposalApi('POST', `/v1/workspaces/${workspaceId}/form/questions/extract`, { body: { html }, slow: true })

export const importStep = (workspaceId, rows, { dryRun = false, formSteps } = {}) =>
  proposalApi('POST', `/v1/workspaces/${workspaceId}/form/questions/import`, {
    body: { rows, ...(dryRun ? { dryRun: true } : {}), ...(formSteps ? { formSteps } : {}) },
  })

export const setFormSteps = (workspaceId, formSteps) =>
  proposalApi('PATCH', `/v1/workspaces/${workspaceId}/form`, { body: { formSteps } })

/** The text of an answer's document, as a form field takes it: paragraphs, lists, line breaks. */
export function docText(doc) {
  if (!doc || typeof doc !== 'object') return ''
  const blocks = []
  const inline = (n) => {
    if (!n) return ''
    if (n.type === 'text') return n.text ?? ''
    if (n.type === 'hardBreak') return '\n'
    return (n.content ?? []).map(inline).join('')
  }
  let inList = false
  const block = (n, prefix = '') => {
    switch (n.type) {
      case 'bulletList':
        inList = false
        for (const item of n.content ?? []) block(item, '- ')
        inList = false
        return
      case 'orderedList':
        inList = false
        ;(n.content ?? []).forEach((item, i) => block(item, `${(n.attrs?.start ?? 1) + i}. `))
        inList = false
        return
      case 'listItem': {
        // The items of one list stay on their own lines, without a blank line between them.
        const [first, ...rest] = n.content ?? []
        const line = `${prefix}${first ? inline(first) : ''}`
        if (inList && blocks.length) blocks[blocks.length - 1] += `\n${line}`
        else blocks.push(line)
        inList = true
        for (const r of rest) block(r, '  ')
        return
      }
      case 'table':
        for (const row of n.content ?? []) blocks.push((row.content ?? []).map((c) => inline(c).trim()).join(' | '))
        return
      default:
        if (n.content?.some((c) => ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'table'].includes(c.type)))
          for (const c of n.content) block(c, prefix)
        else blocks.push(prefix + inline(n))
    }
  }
  block(doc)
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** A choice or table answer carries its value on the document (`attrs.answer`). */
export function docValue(doc) {
  return doc?.attrs?.answer ?? doc?.content?.find?.((n) => n?.attrs?.answer)?.attrs?.answer ?? null
}

/**
 * What to put in the page: the proposal's answer to each question (the `answer` row), done ones
 * only unless the member asks for the rest too.
 */
export function fillPlan(form, { includeNotDone = false, details = null } = {}) {
  const plan = []
  for (const q of form?.questions ?? []) {
    if (isDetailsQuestion(q)) {
      if (details) plan.push(detailItem(q, details))
      continue
    }
    if (['portal', 'uploadedSection', 'budget'].includes(q.answerType)) continue
    const row = (q.answers ?? []).find((a) => a.kind === 'answer' && !a.archived)
    const done = row?.status === 'accepted'
    const base = { questionId: q.id, title: q.title, locate: q.funderField?.locate ?? null, done }
    if (!row || (!done && !includeNotDone) || !row.content) {
      plan.push({ ...base, value: null, skip: row ? (done ? 'empty' : 'not-done') : 'no-answer' })
      continue
    }
    const value = docValue(row.content)
    if (q.answerType === 'choice') plan.push({ ...base, value: { selected: value?.selected ?? [] } })
    else if (q.answerType === 'table') plan.push({ ...base, value: { rows: value?.rows ?? [] }, skip: 'table' })
    else plan.push({ ...base, value: { text: docText(row.content) } })
  }
  return plan
}

// ── The applicant's details ──

/** A funder's field about the applicant (name, address, registration…), typed in from the profile. */
export const isDetailsQuestion = (q) => q?.answerType === 'portal' && q?.funderField?.kind === 'details'

const countryName = (code, lang = 'en') => {
  try {
    return new Intl.DisplayNames([lang], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * Which of the organization's details a field asks for, from its label. Bank details and a phone
 * number are never filled (the first by rule, the second because the platform holds none); a field
 * that names one part of an address or a person is left to the member rather than guessed.
 */
// German and French labels too: many funders' forms are in them (owner, 2026-12-05). These match a
// word's START, so a compound counts ("Telefonnummer", "Organisationsname"); \b cannot see
// umlauts or accents, so the boundary is any non-letter.
const startsWord = (words) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})`, 'u')
const DE_FR = {
  bank: startsWord(['bankverbindung', 'kontoinhaber', 'kreditinstitut', 'kontonummer', 'banque', 'coordonnées bancaires', 'rib\\b', 'titulaire du compte']),
  phone: startsWord(['telefon', 'handy', 'mobilnummer', 'téléphone', 'portable', 'tél\\b']),
  person: startsWord(['vorname', 'nachname', 'familienname', 'ansprechp', 'kontaktperson', 'unterzeichn', 'vertretungsberechtigt', 'gesetzliche[rn]? vertret', 'prénom', 'nom de famille', 'personne de contact', 'interlocut', 'signataire', 'représentant']),
  email: startsWord(['courriel', 'adresse électronique']),
  website: startsWord(['webseite', 'internetseite', 'internetadresse', 'site web', 'site internet']),
  registration: startsWord(['registernummer', 'vereinsregister', 'handelsregister', 'registergericht', 'numéro d.enregistrement', 'siret', 'siren', 'numéro rna']),
  addressPart: startsWord(['straße', 'strasse', 'hausnummer', 'postleitzahl', 'plz\\b', 'ort\\b', 'stadt', 'bundesland', 'landkreis', 'rue\\b', 'code postal', 'ville\\b', 'commune', 'département']),
  address: startsWord(['anschrift', 'adresse', 'postanschrift', 'sitz der']),
  country: startsWord(['land\\b', 'staat\\b', 'pays']),
  legal: startsWord(['rechtsverbindlich', 'offizielle', 'eingetragen', 'raison sociale', 'dénomination']),
  name: startsWord(['name der organisation', 'name des antragst', 'name des trägers', 'organisationsname', 'antragstell', 'träger', 'einrichtung', 'nom de l.organisation', 'nom de la structure', 'raison sociale', 'dénomination', 'structure\\b', 'organisme']),
}

const NOTES = {
  bank: 'Bank details are never filled in — type them yourself.',
  phone: 'No phone number is kept on the platform — type it yourself.',
  person: 'About a person — type it yourself.',
  addressPart: 'One part of the address — type it yourself.',
  identifier: 'Which identifier this asks for is not clear — type it yourself.',
  none: 'Not a detail the platform knows — type it yourself.',
}
const NOT_KEPT = 'Not in your organization’s profile — type it yourself.'

/**
 * The value for one detail key — the same answer whether the label's key came from the rules
 * below or from the platform's model (`placeUnknownDetails`).
 */
export function detailForKey(key, d, lang = 'en') {
  const value = (text, missing) => (text ? { value: { text } } : { value: null, note: missing })
  const withheld = d.financeWithheld
    ? 'Only someone who sees your organization’s finances gets this from its invoicing details — type it yourself.'
    : 'Add it to your organization’s invoicing details, or type it yourself.'
  switch (key) {
    case 'name':
      return value(d.name, NOT_KEPT)
    case 'legalName':
      return value(d.legalName ?? d.name, NOT_KEPT)
    case 'email':
      return value(d.email, withheld)
    case 'website':
      return value(d.website, NOT_KEPT)
    case 'address':
      return value(d.address, withheld)
    case 'country':
      return value(d.country ? countryName(d.country, lang) : null, NOT_KEPT)
    case 'registrationNumber':
      return value(d.registrationNumber, NOT_KEPT)
    default:
      return { value: null, note: NOTES[key] ?? NOTES.none }
  }
}

export function detailFor(title, d) {
  const t = ` ${String(title ?? '').toLowerCase()} `
  const has = (re) => re.test(t)
  if (has(/\b(bank|iban|bic|swift|sort code|routing|account (number|holder|no))\b/) || has(DE_FR.bank))
    return detailForKey('bank', d)
  if (has(/\b(phone|telephone|tel|mobile|fax)\b/) || has(DE_FR.phone)) return detailForKey('phone', d)
  if (
    has(/\b(contact person|first name|last name|surname|given name|signatory|representative|position|job title)\b/) ||
    has(DE_FR.person)
  )
    return detailForKey('person', d)
  if (has(/\be-?mail\b/) || has(DE_FR.email)) return detailForKey('email', d)
  if (has(/\b(website|web site|homepage|url)\b/) || has(DE_FR.website)) return detailForKey('website', d)
  // A funder id's own name may hold any character ("PIC (EU)", "VAT no."), so it is escaped.
  const id = (d.identifiers ?? []).find((i) => {
    const name = typeof i?.type === 'string' ? i.type.trim().toLowerCase() : ''
    if (!name) return false
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return has(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`))
  })
  if (id) return id.value ? { value: { text: id.value } } : { value: null, note: NOT_KEPT }
  if (
    has(/\b(registration|register|registered|company|charity|commercial) (number|no|id)\b|\bregistration\b/) ||
    has(DE_FR.registration)
  )
    return detailForKey('registrationNumber', d)
  if (has(/\bcountry\b/)) return detailForKey('country', d)
  // An address PART before a German or French country word: "Bundesland" or "Landkreis" is not one.
  if (has(/\b(street|post ?code|postal code|zip|city|town|region|state|province|house number)\b/) || has(DE_FR.addressPart))
    return detailForKey('addressPart', d)
  if (has(DE_FR.country)) return detailForKey('country', d, has(/pays/) ? 'fr' : 'de')
  if (has(/\baddress\b/) || has(DE_FR.address)) return detailForKey('address', d)
  if (has(/\bname\b|\b(organi[sz]ation|applicant|legal entity|entity)\b/) || has(DE_FR.name)) {
    const legal = has(/\b(legal|official|registered)\b/) || has(DE_FR.legal)
    return detailForKey(legal ? 'legalName' : 'name', d)
  }
  // No rule placed it: `placeUnknownDetails` may still ask the platform.
  return { ...detailForKey('none', d), unplaced: true }
}

function detailItem(q, details) {
  const { value, note, unplaced } = detailFor(q.title, details)
  const base = { questionId: q.id, title: q.title, locate: q.funderField?.locate ?? null, done: true }
  if (value) return { ...base, value }
  return { ...base, value: null, skip: 'detail', note, ...(unplaced ? { unplaced: true } : {}) }
}

/**
 * The labels no rule could place (another language, an unusual wording) are named by the platform
 * — the LABELS only; the values are matched here with the same rules. Best-effort: on any failure
 * those fields stay for the member to type, as before. Returns the plan with what was placed.
 */
export const classifyDetailLabels = async (workspaceId, labels) => {
  const body = await proposalApi('POST', `/v1/workspaces/${workspaceId}/application/applicant-details/classify`, {
    body: { labels },
  })
  return Array.isArray(body?.keys) ? body.keys : null
}

export async function placeUnknownDetails(workspaceId, plan, details, classify = classifyDetailLabels) {
  const open = plan.filter((p) => p.unplaced && p.title)
  if (!details || open.length === 0) return plan
  let keys = null
  try {
    keys = await classify(
      workspaceId,
      open.slice(0, 40).map((p) => String(p.title).slice(0, 200)),
    )
  } catch {
    keys = null
  }
  if (!keys) return plan
  const placed = new Map()
  open.slice(0, 40).forEach((p, i) => {
    const key = keys[i]
    if (!key || key === 'none') return
    const { value, note } = detailForKey(key, details)
    const { unplaced: _drop, ...rest } = p
    placed.set(p, value ? { ...rest, value, skip: undefined, note: undefined } : { ...rest, note })
  })
  return plan.map((p) => {
    const next = placed.get(p)
    if (!next) return p
    // Leave no undefined keys behind: the plan is sent to the page as it is.
    return Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined))
  })
}

// ── Curation ──

export async function submitCuration({ text, sourceUrl, note }) {
  const conn = await getConnection()
  if (!conn) throw new ApiError('Not connected.')
  const { api } = await urls()
  const res = await fetchWithin(
    `${api}/webhooks/curated`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: conn.token, text, sourceUrl, note }),
    },
    timeoutMs(false),
  )
  if (!res.ok) {
    const b = await res.json().catch(() => ({}))
    throw new ApiError(b.message ?? b.error ?? `Sending failed (${res.status}).`, { status: res.status })
  }
  return res.json().catch(() => ({}))
}
