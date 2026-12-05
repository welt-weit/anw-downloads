// Action Network Worldwide — the step logic, pure (no browser calls), so it can be tested alone.

/**
 * One step, drawn by the agent in each frame the extension could read, as ONE snapshot for the
 * API: the top page first, then each frame. The step counter comes from whichever frame shows it.
 */
export function mergeSnapshots(frames) {
  const ordered = [...frames].filter(Boolean).sort((a, b) => (a.top === b.top ? 0 : a.top ? -1 : 1))
  const counts = { fields: 0, uploads: 0, rich: 0, custom: 0 }
  let step = { current: null, total: null, title: '' }
  const read = new Set()
  const other = new Set()
  for (const f of ordered) {
    for (const k of Object.keys(counts)) counts[k] += f.counts?.[k] ?? 0
    if (step.current == null && f.step?.current != null) step = f.step
    else if (!step.title && f.step?.title) step = { ...step, title: f.step.title }
    try {
      read.add(new URL(f.url).origin)
    } catch {
      /* about:blank and the like */
    }
    for (const o of f.otherFrames ?? []) other.add(o)
  }
  for (const o of read) other.delete(o)
  const top = ordered.find((f) => f.top) ?? ordered[0]
  return {
    html: `<form data-anw-snapshot="1">${ordered.map((f) => f.html ?? '').join('')}</form>`,
    counts,
    step,
    title: top?.title ?? '',
    url: top?.url ?? '',
    unreadFrames: [...other],
  }
}

/**
 * What makes a step this step: its counter and the labels of its fields, in order. Not the values
 * (the member may type between reading and adding) nor the hints (a live character counter changes).
 * Many funders' Next swaps the step in place, with no page load, so this is how the panel notices.
 */
export function stepSignature(snap) {
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  const labels = []
  for (const m of (snap?.html ?? '').matchAll(/data-anw-locate="([^"]*)"/g)) {
    let label
    try {
      label = JSON.parse(unescape(m[1])).label ?? ''
    } catch {
      label = m[1]
    }
    // A choice repeats its field's locate once per option: one label per field.
    if (labels[labels.length - 1] !== label) labels.push(label)
  }
  return JSON.stringify([snap?.step?.current ?? null, snap?.step?.title ?? '', labels])
}

/** The number this step gets: the page's own counter, else one after what was brought in. */
export function stepNumber(snapshotStep, formSteps) {
  if (snapshotStep?.current) return snapshotStep.current
  return (formSteps?.read ?? 0) + 1
}

/** "Step 2 — Budget", or the page's own name for the step. */
export function stepLabel(n, snapshotStep) {
  const title = (snapshotStep?.title ?? '').trim()
  return title ? `Step ${n} — ${title}`.slice(0, 200) : `Step ${n}`
}

/**
 * The read questions as import rows. A question with no section of its own carries the step's
 * label, so a form that numbers each step from 1 never takes step 2's "1" for step 1's.
 */
export function rowsFromRead(questions, label) {
  return questions.map((q) => {
    const row = {}
    for (const k of ['part', 'ref', 'title', 'prompt', 'guidance', 'limitType', 'limitValue', 'kind', 'options', 'multiple', 'columns', 'required', 'locate'])
      if (q[k] !== undefined && q[k] !== null) row[k] = q[k]
    if (!row.part) row.step = label
    return row
  })
}

/** Where the reading stands after this step: the count moves on, never back. */
export function nextFormSteps(formSteps, n, snapshotStep) {
  const read = Math.max(formSteps?.read ?? 0, n)
  const total = snapshotStep?.total ?? formSteps?.total ?? null
  return total ? { read: Math.min(read, total), total: Math.max(total, read) } : { read, more: true }
}

const RANK = { filled: 6, 'too-long': 5, 'not-sure': 4, 'by-hand': 3, kept: 2, 'no-answer': 1, 'not-here': 0 }

/** Each frame answers for every question; a question is where it was found. */
export function mergeFillResults(perFrame) {
  const out = {}
  for (const results of perFrame) {
    for (const [id, r] of Object.entries(results ?? {})) {
      if (!out[id] || (RANK[r.status] ?? 0) > (RANK[out[id].status] ?? 0)) out[id] = r
    }
  }
  return out
}

/** The fill results for the panel, in the groups the member acts on. Questions not on this step are left out. */
export function groupFillResults(plan, results) {
  const groups = { filled: [], check: [], byHand: [], kept: [], notAnswered: [] }
  for (const item of plan) {
    const r = results[item.questionId]
    if (!r || r.status === 'not-here') continue
    const row = { title: item.title, note: r.note ?? '' }
    if (r.status === 'filled') groups.filled.push(row)
    else if (r.status === 'too-long' || r.status === 'not-sure') groups.check.push(row)
    else if (r.status === 'by-hand') groups.byHand.push(row)
    else if (r.status === 'kept') groups.kept.push(row)
    // A detail the platform does not hold (or never fills, as bank details): the member's to type.
    else if (r.status === 'no-answer' && item.skip === 'detail') groups.byHand.push({ ...row, note: item.note ?? '' })
    else if (r.status === 'no-answer')
      groups.notAnswered.push({
        ...row,
        note: item.skip === 'not-done' ? 'The answer is not marked done yet.' : '',
      })
  }
  return groups
}
