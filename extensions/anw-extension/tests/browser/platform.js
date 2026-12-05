// A small stand-in for the platform, for the side panel's browser tests and the store screenshots.
// The funder's form is served from the one host the extension may read without asking, so no
// permission prompt appears.
import { readFileSync } from 'node:fs'

export const FORM = readFileSync(new URL('../fixtures/form.html', import.meta.url), 'utf8')
export const API = 'https://api.actionnetwork.world'
export const FORM_URL = `${API}/test/funder-form`
export const PROPOSAL = '11111111-2222-4333-8444-555555555555'

/** A small stand-in for the platform's proposal routes, reached through MCP `call_proposal_api`. */
export function platform({ form = FORM, answers, isLead = true, details = null } = {}) {
  const questions = []
  const calls = []
  // `details`: { titles, record, keys(labels) } — questions the platform holds as the organization's
  // own details (a portal item, AD-48), the record it answers them from, and its fallback's keys.
  const classified = []
  let hang = false
  // A route the platform refuses from now on: `${method} ${path}` → status (the MCP endpoint's own
  // 401 when the token has ended, a route's 4xx otherwise).
  const refuse = new Map()
  const answered = answers ?? {
    'Organisation name': { text: 'Example Water Trust' },
    'Project summary': { text: 'We bring clean water.' },
  }
  const answer = (title) => answered[title] ?? null
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

  function route(method, path, body) {
    if (method === 'GET' && path === '/v1/applications')
      return { items: [{ workspaceId: PROPOSAL, title: 'Clean water for four villages', isLead, outcome: null }] }
    if (method === 'GET' && path === `/v1/workspaces/${PROPOSAL}/form`)
      return {
        form: { formSteps: questions.length ? { read: Math.max(...questions.map((q) => q.stepNo)), total: null } : null },
        questions: questions.map((q) => {
          const a = answer(q.title)
          if (details?.titles.includes(q.title))
            return { id: q.id, title: q.title, answerType: 'portal', funderField: { kind: 'details', locate: q.locate }, answers: [] }
          return {
            id: q.id,
            title: q.title,
            answerType: 'text',
            funderField: { locate: q.locate },
            answers: a
              ? [{ kind: 'answer', status: 'accepted', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: a.text }] }] } }]
              : [],
          }
        }),
      }
    if (method === 'POST' && path.endsWith('/form/questions/extract')) {
      const seen = new Map()
      // Roughly what the platform's reader makes of each control.
      for (const m of body.html.matchAll(/<(\w+)([^>]*?)data-anw-locate="([^"]+)"/g)) {
        const locate = JSON.parse(unescape(m[3]))
        const type = /type="(\w+)"/.exec(m[2])?.[1]
        const kind =
          m[1] === 'select' || type === 'radio' ? 'choice' : type === 'file' ? 'upload' : m[1] === 'input' && (!type || type === 'text') ? 'short' : 'text'
        if (!seen.has(locate.label)) seen.set(locate.label, { title: locate.label, kind, locate })
      }
      return { questions: [...seen.values()] }
    }
    if (method === 'POST' && path.endsWith('/form/questions/import')) {
      const fields = body.rows.map((r) => ({ outcome: questions.some((q) => q.title === r.title) ? 'existing' : 'added' }))
      if (!body.dryRun) {
        for (const r of body.rows)
          if (!questions.some((q) => q.title === r.title))
            questions.push({ id: `q${questions.length + 1}`, title: r.title, locate: r.locate ?? null, stepNo: body.formSteps?.read ?? 1 })
      }
      return { dryRun: !!body.dryRun, created: fields.filter((f) => f.outcome === 'added').length, deliveries: 0, fields }
    }
    if (method === 'PATCH' && path === `/v1/workspaces/${PROPOSAL}/form`) return { ok: true }
    if (details && method === 'GET' && path === `/v1/workspaces/${PROPOSAL}/application/applicant-details`) return details.record
    if (details && method === 'POST' && path === `/v1/workspaces/${PROPOSAL}/application/applicant-details/classify`) {
      classified.push(...body.labels)
      return { keys: details.keys(body.labels) }
    }
    return null
  }

  return {
    questions,
    calls,
    classified,
    hangNext() {
      hang = true
    },
    refuse(call, status) {
      refuse.set(call, status)
    },
    async handle(r) {
      const url = new URL(r.request().url())
      if (url.pathname === '/test/funder-form') return r.fulfill({ status: 200, contentType: 'text/html', body: form })
      if (url.pathname !== '/v1/mcp') return r.fulfill({ status: 404, body: '' })
      const rpc = r.request().postDataJSON()
      const { method, path, body } = rpc.params.arguments
      calls.push(`${method} ${path}`)
      if (hang) {
        hang = false
        return // never answers: the platform or the network has stalled
      }
      const refused = refuse.get(`${method} ${path}`)
      if (refused === 401) return r.fulfill({ status: 401, body: '' })
      if (refused)
        return r.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { content: [{ type: 'text', text: JSON.stringify({ status: refused, body: { message: 'This proposal no longer exists.' } }) }] },
          }),
        })
      const out = route(method, path, body)
      const payload = out ? { status: 200, body: out } : { status: 404, body: { message: 'Not found' } }
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } }),
      })
    },
  }
}

