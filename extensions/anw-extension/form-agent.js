// Action Network Worldwide — the form agent.
//
// Injected into the funder's page (every frame the member allowed) when they click "Read this
// step" or "Fill in answers". It does two things and nothing else:
//
//   snapshot() — draws the step the member can SEE as plain, standard markup for the API's form
//                reader: one control per field, the label the page shows, help text, limits,
//                options, and where the field sits (`data-anw-locate`). What the member typed is
//                never copied: every control is drawn new, empty.
//   fill(plan) — puts answers into the matching fields, marks each one it filled, and reports
//                what it could not fill. It never clicks a button, never submits, never touches a
//                file field, and never ticks a box that confirms something on the member's behalf.
//
// The markup it writes is a contract with the API (anw-api `services/form-html.ts`, "SNAPSHOT").
(() => {
  // Injected on every click. The page keeps the copy from the first click, so a second injection
  // is a no-op, unless the extension was updated since: then the newer agent replaces the older.
  const VERSION = 5
  if (globalThis.__anwFormAgent?.version === VERSION) return
  globalThis.__anwFormAgent?.clearMarks?.()

  const SKIP_INPUT = new Set(['hidden', 'submit', 'button', 'reset', 'password', 'image', 'search'])
  const MAX_FIELDS = 400
  const MARK = 'data-anw-filled'
  /** Input types the snapshot keeps: the platform shows a date or number input for them. */
  const TYPED_INPUTS = new Set(['date', 'datetime-local', 'number'])
  const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim()
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  const norm = (s) =>
    clean(s)
      .toLowerCase()
      .replace(/[*:?.!]+$/g, '')
      .replace(/\(required\)|\(optional\)/g, '')
      .replace(/[‘’]/g, "'")
      .replace(/\s+/g, ' ')
      .trim()

  // ── Seeing what the member sees ──

  function isVisible(el) {
    if (!el || !el.ownerDocument) return false
    if (typeof el.checkVisibility === 'function') {
      // A real browser: layout decides. A field the form hides off-screen for its own widget (a
      // native select behind a custom dropdown) is not what the member fills.
      if (!el.checkVisibility({ checkVisibilityCSS: true })) return false
      // Shown to layout but not to the member: parked outside the page (an editor's original
      // textarea at left:-9999px) or shrunk to a screen-reader-only pixel.
      const r = el.getBoundingClientRect()
      const w = el.ownerDocument.defaultView
      if (r.width <= 1 && r.height <= 1) return false
      if (r.right + (w?.scrollX ?? 0) <= 0 || r.bottom + (w?.scrollY ?? 0) <= 0) return false
      return true
    }
    // No layout (a test DOM): the styles and attributes that hide.
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.getAttribute('aria-hidden') === 'true') return false
      const st = n.ownerDocument.defaultView?.getComputedStyle(n)
      if (st && (st.display === 'none' || st.visibility === 'hidden')) return false
    }
    return true
  }

  /** Every element under `root`, through open shadow roots and same-origin frames, in page order. */
  function* walk(root, frame) {
    const stack = [{ node: root, frame }]
    while (stack.length) {
      const { node, frame: f } = stack.pop()
      const kids = []
      if (node.shadowRoot) kids.push(...node.shadowRoot.children)
      if (node.children) kids.push(...node.children)
      for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], frame: f })
      if (node.nodeType !== 1) continue
      yield { el: node, frame: f }
      if (node.tagName === 'IFRAME' || node.tagName === 'FRAME') {
        let doc = null
        try {
          doc = node.contentDocument
        } catch {
          doc = null
        }
        if (doc?.body && isVisible(node)) {
          const into = [f, cssPath(node)].filter(Boolean).join(' >> ')
          stack.push({ node: doc.body, frame: into })
        }
      }
    }
  }

  /** A path that finds the element again in its own document, anchored on the nearest id. */
  function cssPath(el) {
    const parts = []
    for (let n = el; n && n.nodeType === 1 && parts.length < 12; n = n.parentElement) {
      if (n.id && /^[A-Za-z][\w-]*$/.test(n.id)) {
        parts.unshift(`#${n.id}`)
        break
      }
      const tag = n.tagName.toLowerCase()
      const parent = n.parentElement
      if (!parent) {
        parts.unshift(tag)
        break
      }
      const same = [...parent.children].filter((c) => c.tagName === n.tagName)
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(n) + 1})` : tag)
    }
    return parts.join(' > ')
  }

  /** An editable box. `isContentEditable` where the browser computes it, else the attribute. */
  const editable = (el) => {
    if (!el || el.nodeType !== 1) return false
    if (typeof el.isContentEditable === 'boolean') return el.isContentEditable
    const v = el.getAttribute('contenteditable')
    if (v === 'false') return false
    if (v === '' || v === 'true' || v === 'plaintext-only') return true
    return editable(el.parentElement)
  }

  const rootOf = (el) => el.getRootNode?.() ?? el.ownerDocument
  const byIdIn = (el, id) => {
    const root = rootOf(el)
    return (root.getElementById ? root.getElementById(id) : root.querySelector?.(`#${CSS.escape(id)}`)) ?? null
  }
  const textOfIds = (el, ids) =>
    clean(
      (ids ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => byIdIn(el, id)?.textContent ?? '')
        .join(' '),
    )

  /** The text of a label without the control inside it (a wrapping label holds its input). */
  function labelText(label) {
    const copy = label.cloneNode(true)
    for (const c of copy.querySelectorAll('input, select, textarea, [contenteditable], .sr-only, [aria-hidden="true"]'))
      c.remove()
    return clean(copy.textContent)
  }

  /** The words the page puts on a control, the way the browser names it to a screen reader. */
  function labelOf(el) {
    const labelled = textOfIds(el, el.getAttribute('aria-labelledby'))
    if (labelled) return labelled
    if (el.id) {
      const root = rootOf(el)
      const lab = root.querySelector?.(`label[for="${CSS.escape(el.id)}"]`)
      if (lab) {
        const t = labelText(lab)
        if (t) return t
      }
    }
    const wrap = el.closest('label')
    if (wrap) {
      const t = labelText(wrap)
      if (t) return t
    }
    const aria = clean(el.getAttribute('aria-label'))
    if (aria) return aria
    // A rich-text editor in a frame (TinyMCE): named by the textarea it stands in for.
    const host = el.ownerDocument.defaultView?.frameElement
    if (host && el === el.ownerDocument.body) {
      // TinyMCE names its frame "#<field>_ifr" and titles it "Rich Text Area": the field's own
      // label comes first.
      const id = /_ifr$/.test(host.id ?? '') ? host.id.replace(/_ifr$/, '') : ''
      const lab = id ? host.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : null
      if (lab && labelText(lab)) return labelText(lab)
      const fromHost = labelOf(host)
      if (fromHost) return fromHost
    }
    const title = clean(el.getAttribute('title'))
    if (title) return title
    return nearbyText(el) || clean(el.getAttribute('placeholder'))
  }

  /** The text just before a control in its own box, for forms that label with a plain <div>. */
  function nearbyText(el) {
    let box = el
    for (let depth = 0; depth < 4 && box; depth++, box = box.parentElement) {
      for (let s = box.previousElementSibling, i = 0; s && i < 3; s = s.previousElementSibling, i++) {
        if (s.matches('input, select, textarea, button, [contenteditable]')) break
        if (s.querySelector('input, select, textarea, [contenteditable="true"]')) break
        const t = clean(s.textContent)
        if (t && t.length <= 300) return t
      }
    }
    return ''
  }

  /** Help the page puts beside a field: what it names in aria-describedby, else a hint in its box. */
  function helpOf(el) {
    const described = textOfIds(el, el.getAttribute('aria-describedby'))
    if (described) return described
    const box = el.closest('.form-group, .field, .form-field, .question, li, [class*="field"], [class*="Field"]')
    const hint = box?.querySelector('.hint, .help, .help-block, .description, .instructions, small, [class*="hint"], [class*="help"], [class*="description"]')
    return hint && !hint.contains(el) ? clean(hint.textContent).slice(0, 1000) : ''
  }

  const requiredOf = (el, label) =>
    el.required === true ||
    el.getAttribute('aria-required') === 'true' ||
    /\*\s*$|\(required\)/i.test(label)

  const stripMarks = (label) => clean(label.replace(/\s*\*\s*$/, '').replace(/\s*\(required\)\s*$/i, ''))

  /** A word cap the page states — in the label, the help, or a counter ("0 / 300 words"). */
  function wordsOf(...texts) {
    for (const t of texts) {
      const m = /(?:max(?:imum)?|up to|no more than|limit(?:ed)? to|\/)\s*([\d][\d,.\s]{0,6})\s*words?/i.exec(t ?? '') ??
        /([\d][\d,.]{0,6})\s*words?\s*(?:max(?:imum)?|limit)/i.exec(t ?? '')
      if (m) {
        const n = Number.parseInt(m[1].replace(/[^\d]/g, ''), 10)
        if (n > 0) return n
      }
    }
    return 0
  }

  function counterNear(el) {
    const box = el.parentElement?.parentElement ?? el.parentElement
    if (!box) return ''
    const t = clean(box.textContent)
    const m = /\b\d+\s*\/\s*\d+\s*(words?|characters?|chars?)?\b/i.exec(t)
    return m ? m[0] : ''
  }

  /** "Step 2 of 6", or a step list with the current one marked. */
  function stepOf(doc) {
    const text = clean(doc.body?.innerText ?? doc.body?.textContent ?? '').slice(0, 20000)
    const m = /\bstep\s+(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})(?!\d)/i.exec(text) ?? /\b(\d{1,2})\s*\/\s*(\d{1,2})\s+steps?\b/i.exec(text)
    const current = doc.querySelector('[aria-current="step"]')
    const title = current ? clean(current.textContent).slice(0, 200) : ''
    if (m) return { current: Number(m[1]), total: Number(m[2]), title }
    if (current) {
      const list = current.closest('ol, ul, [role="list"], [role="tablist"]')
      const items = list ? [...list.children] : []
      const i = items.findIndex((c) => c === current || c.contains(current))
      return { current: i >= 0 ? i + 1 : null, total: items.length || null, title }
    }
    return { current: null, total: null, title: '' }
  }

  // ── Reading the fields ──

  function optionLabel(input) {
    return labelOf(input) || clean(input.value)
  }

  function ariaOptionText(o) {
    return clean(o.getAttribute('aria-label') || o.textContent)
  }

  /** The question a group of choices asks — its legend or group label, never one option's label. */
  function groupQuestion(box) {
    if (!box) return ''
    const labelled = textOfIds(box, box.getAttribute('aria-labelledby'))
    if (labelled) return labelled
    const aria = clean(box.getAttribute('aria-label'))
    if (aria) return aria
    const legend = box.tagName === 'FIELDSET' ? box.querySelector(':scope > legend') : null
    if (legend) return clean(legend.textContent)
    return nearbyText(box)
  }

  const groupBoxOf = (el) =>
    el.closest('fieldset, [role="radiogroup"], [role="group"]') ??
    el.closest('.form-group, .field, .question, li, [class*="field"]')

  /**
   * The fields of the visible step, in page order: { kind, el, label, ... } — one entry per
   * question, a group of radios or checkboxes being one.
   */
  function readFields(doc) {
    const fields = []
    const seen = new Set()
    let part = ''
    for (const { el, frame } of walk(doc.body ?? doc, '')) {
      if (fields.length >= MAX_FIELDS) break
      if (seen.has(el)) continue
      if (/^H[1-4]$/.test(el.tagName) || el.getAttribute('role') === 'heading') {
        if (isVisible(el) && !el.closest('label, [role="radiogroup"], [role="group"], fieldset')) {
          const t = clean(el.textContent)
          if (t && t.length <= 200) part = t
        }
        continue
      }
      const f = fieldOf(el, seen)
      if (!f) continue
      f.frame = frame
      f.part = part
      fields.push(f)
    }
    return fields
  }

  function fieldOf(el, seen) {
    const tag = el.tagName
    const role = el.getAttribute('role')
    // A table of inputs with column headings: a list of rows to fill (a budget, milestones).
    if (tag === 'TABLE' && isVisible(el)) {
      const heads = [...el.querySelectorAll('thead th, tr:first-child th')].map((th) => clean(th.textContent)).filter(Boolean)
      const inputs = el.querySelectorAll('tbody input:not([type="hidden"]), tbody textarea, tbody select')
      if (heads.length >= 2 && inputs.length >= 2) {
        for (const c of el.querySelectorAll('input, textarea, select, [contenteditable]')) seen.add(c)
        const caption = clean(el.querySelector('caption')?.textContent) || labelOf(el) || groupQuestion(el.parentElement)
        if (caption) return { kind: 'table', el, label: caption, columns: heads }
      }
      return null
    }

    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase()
      if (SKIP_INPUT.has(type) || el.disabled || el.readOnly) return null
      if (type === 'radio' || type === 'checkbox') return choiceGroup(el, type, seen)
      if (!isVisible(el)) return null
      if (type === 'file') return { kind: 'upload', el, label: labelOf(el) }
      return { kind: 'short', el, label: labelOf(el), maxLength: el.maxLength > 0 ? el.maxLength : 0, inputType: type }
    }
    if (tag === 'TEXTAREA') {
      if (el.disabled || el.readOnly || !isVisible(el)) return null
      return { kind: 'text', el, label: labelOf(el), maxLength: el.maxLength > 0 ? el.maxLength : 0 }
    }
    if (tag === 'SELECT') {
      if (el.disabled || !isVisible(el)) return null
      const options = [...el.options].map((o) => clean(o.textContent)).filter((o) => o && !/^(please\s+)?(select|choose)\b|^-+$|^…$/i.test(o))
      return { kind: 'choice', el, label: labelOf(el), options, multiple: el.multiple }
    }
    // A rich-text editor: one editable box, not each paragraph inside it.
    if (
      (editable(el) && !editable(el.parentElement)) ||
      (role === 'textbox' && el.getAttribute('aria-readonly') !== 'true')
    ) {
      if (!isVisible(el) && el !== el.ownerDocument.body) return null
      if (el.getAttribute('aria-disabled') === 'true') return null
      for (const c of el.querySelectorAll('*')) seen.add(c)
      return { kind: 'text', el, label: labelOf(el), rich: true }
    }
    if (role === 'radiogroup' || (role === 'group' && el.querySelector('[role="checkbox"], [role="switch"]'))) {
      const opts = [...el.querySelectorAll('[role="radio"], [role="checkbox"], [role="switch"]')].filter(isVisible)
      if (!opts.length || !isVisible(el)) return null
      for (const o of opts) seen.add(o)
      seen.add(el)
      const multiple = role !== 'radiogroup'
      const label = groupQuestion(el)
      if (opts.length === 1 && multiple) return { kind: 'tick', el: opts[0], label: label || ariaOptionText(opts[0]), tick: ariaOptionText(opts[0]), aria: true }
      return { kind: 'choice', el, label, options: opts.map(ariaOptionText), multiple, aria: true, optionEls: opts }
    }
    if ((role === 'checkbox' || role === 'switch') && isVisible(el)) {
      return { kind: 'tick', el, label: labelOf(el) || ariaOptionText(el), tick: ariaOptionText(el), aria: true }
    }
    if (role === 'listbox' && isVisible(el) && !el.closest('[role="combobox"]')) {
      const opts = [...el.querySelectorAll('[role="option"]')]
      for (const o of opts) seen.add(o)
      if (!opts.length) return null
      return { kind: 'choice', el, label: labelOf(el), options: opts.map(ariaOptionText), multiple: el.getAttribute('aria-multiselectable') === 'true', aria: true, optionEls: opts }
    }
    if (role === 'combobox' && isVisible(el) && tag !== 'INPUT' && tag !== 'SELECT') {
      const list = byIdIn(el, el.getAttribute('aria-controls') ?? el.getAttribute('aria-owns') ?? '')
      const opts = list ? [...list.querySelectorAll('[role="option"]')].map(ariaOptionText).filter(Boolean) : []
      return { kind: opts.length ? 'choice' : 'short', el, label: labelOf(el), options: opts, combobox: true }
    }
    return null
  }

  function choiceGroup(input, type, seen) {
    const box = groupBoxOf(input)
    const form = input.form ?? input.ownerDocument
    let members
    if (input.name) {
      members = [...(form.querySelectorAll?.(`input[type="${type}"]`) ?? [])].filter((c) => c.name === input.name)
      // Checkboxes each with their own name: the box they share is the group.
      if (type === 'checkbox' && members.length === 1 && box) {
        members = [...box.querySelectorAll('input[type="checkbox"]')]
      }
    } else members = box ? [...box.querySelectorAll(`input[type="${type}"]`)] : [input]
    for (const m of members) seen.add(m)
    members = members.filter((m) => isVisible(m) || isVisible(m.closest('label') ?? m.parentElement))
    members = members.filter((m) => !m.disabled)
    if (!members.length) return null
    const question = groupQuestion(box && box.contains(members[members.length - 1]) ? box : null)
    if (type === 'checkbox' && members.length === 1) {
      const tick = optionLabel(members[0])
      return { kind: 'tick', el: members[0], label: question && question !== tick ? question : tick, tick, question }
    }
    return {
      kind: 'choice',
      el: members[0],
      label: question,
      options: members.map(optionLabel),
      multiple: type === 'checkbox',
      optionEls: members,
      native: type,
    }
  }

  // ── Drawing the snapshot ──

  function locateOf(f, frameKey) {
    const el = f.el
    const loc = {}
    if (el.id) loc.id = el.id
    const name = el.getAttribute?.('name')
    if (name) loc.name = name
    if (f.label) loc.label = stripMarks(f.label).slice(0, 300)
    loc.path = cssPath(el).slice(0, 300)
    const frame = [frameKey, f.frame].filter(Boolean).join(' >> ')
    if (frame) loc.frame = frame.slice(0, 300)
    return loc
  }

  /** The step as the API's reader takes it. Never copies a value the member typed. */
  // ── Noticing the funder's own Next ──
  // Many forms swap the next step in place: no page load, often no new address, so the panel
  // cannot see it and would keep showing the step before. After the member clicks, submits or
  // presses Enter here, the fields' labels are compared with the step last read or filled; when
  // they differ the panel is told and forgets that step. Only labels: what the member types does
  // not change them.
  const stepKey = () =>
    readFields(document)
      .map((f) => stripMarks(f.label ?? ''))
      .join('\n')
  let watch = null
  function watchStep() {
    const key = stepKey()
    if (watch) {
      watch.key = key
      return
    }
    watch = { key, timer: 0 }
    const check = () => {
      clearTimeout(watch.timer)
      watch.timer = setTimeout(() => {
        if (globalThis.__anwFormAgent?.version !== VERSION) return // a newer agent watches now
        const now = stepKey()
        if (now === watch.key) return
        watch.key = now
        try {
          chrome.runtime.sendMessage({ type: 'anw:step-changed' }).catch(() => {})
        } catch {
          /* the extension was reloaded: nobody to tell */
        }
      }, 600)
    }
    document.addEventListener('click', check, true)
    document.addEventListener('submit', check, true)
    document.addEventListener('keyup', (e) => e.key === 'Enter' && check(), true)
  }

  function snapshot(frameKey) {
    watchStep()
    const doc = document
    const fields = readFields(doc)
    const out = []
    let n = 0
    let section = null
    const counts = { fields: 0, uploads: 0, rich: 0, custom: 0 }
    for (const f of fields) {
      const label = stripMarks(f.label ?? '')
      if (!label) continue
      if (f.part !== section) {
        if (section !== null) out.push('</section>')
        out.push(`<section><h2>${esc(f.part)}</h2>`)
        section = f.part
      }
      n++
      counts.fields++
      if (f.kind === 'upload') counts.uploads++
      if (f.rich) counts.rich++
      if (f.aria || f.combobox) counts.custom++
      const id = `f${n}`
      const loc = ` data-anw-locate="${esc(JSON.stringify(locateOf(f, frameKey)))}"`
      const help = f.el ? helpOf(f.el) : ''
      const helpId = help ? `h${n}` : ''
      const described = helpId ? ` aria-describedby="${helpId}"` : ''
      const req = requiredOf(f.el, f.label ?? '') ? ' required' : ''
      const words = wordsOf(f.label, help, f.el ? counterNear(f.el) : '')
      const maxWords = words ? ` data-maxwords="${words}"` : ''
      const helpHtml = helpId ? `<div id="${helpId}" class="hint">${esc(help)}</div>` : ''
      if (f.kind === 'table') {
        out.push(
          `<div data-anw-kind="table" data-anw-title="${esc(label)}" data-anw-columns="${esc(JSON.stringify(f.columns))}"${loc}${described}></div>${helpHtml}`,
        )
      } else if (f.kind === 'choice') {
        if (f.optionEls || f.native) {
          const role = f.multiple ? 'group' : 'radiogroup'
          const type = f.multiple ? 'checkbox' : 'radio'
          const opts = f.options
            .map((o, i) => `<input type="${type}" id="${id}-${i}"${loc}><label for="${id}-${i}">${esc(o)}</label>`)
            .join('')
          out.push(
            `<div role="${role}" aria-labelledby="q${n}"${req ? ' class="required"' : ''}${described}><span id="q${n}">${esc(label)}</span>${opts}</div>${helpHtml}`,
          )
        } else {
          const opts = f.options.map((o) => `<option>${esc(o)}</option>`).join('')
          out.push(
            `<label for="${id}">${esc(label)}</label><select id="${id}"${f.multiple ? ' multiple' : ''}${req}${loc}${described}><option>Select…</option>${opts}</select>${helpHtml}`,
          )
        }
      } else if (f.kind === 'tick') {
        const q = f.question || (label !== f.tick ? label : '')
        const input = `<input type="checkbox" id="${id}"${loc}><label for="${id}">${esc(f.tick || label)}</label>`
        out.push(q ? `<div role="group" aria-labelledby="q${n}"><span id="q${n}">${esc(q)}</span>${input}</div>` : input)
      } else if (f.kind === 'upload') {
        out.push(`<label for="${id}">${esc(label)}</label><input type="file" id="${id}"${req}${loc}${described}>${helpHtml}`)
      } else if (f.kind === 'text') {
        const max = f.maxLength ? ` maxlength="${f.maxLength}"` : ''
        out.push(`<label for="${id}">${esc(label)}</label><textarea id="${id}"${max}${maxWords}${req}${loc}${described}></textarea>${helpHtml}`)
      } else {
        const max = f.maxLength ? ` maxlength="${f.maxLength}"` : ''
        // A date or number field says so, so its answer gets a matching input on the platform.
        const inputType = TYPED_INPUTS.has(f.inputType) ? f.inputType : 'text'
        out.push(`<label for="${id}">${esc(label)}</label><input type="${inputType}" id="${id}"${max}${maxWords}${req}${loc}${described}>${helpHtml}`)
      }
    }
    if (section !== null) out.push('</section>')
    // Frames this one cannot read itself: the extension reads them on its own, if allowed.
    const otherFrames = [...doc.querySelectorAll('iframe[src]')]
      .filter(isVisible)
      .map((f) => {
        try {
          return f.contentDocument ? null : new URL(f.src, location.href).origin
        } catch {
          return null
        }
      })
      .filter(Boolean)
    return {
      html: out.join(''),
      counts,
      step: stepOf(doc),
      title: clean(doc.title).slice(0, 200),
      url: `${location.origin}${location.pathname}`,
      otherFrames: [...new Set(otherFrames)],
    }
  }

  // ── Filling ──

  function frameDoc(frameChain) {
    let doc = document
    for (const path of (frameChain ?? '').split(' >> ').filter(Boolean)) {
      const host = doc.querySelector(path)
      let inner = null
      try {
        inner = host?.contentDocument ?? null
      } catch {
        inner = null
      }
      if (!inner) return null
      doc = inner
    }
    return doc
  }

  /** The field a question names on this page — by its place, checked against its label. */
  function findField(item, frameKey) {
    const loc = item.locate ?? {}
    const frame = loc.frame ?? ''
    let chain = frame
    if (frameKey) {
      if (!frame.startsWith(frameKey)) return { notHere: true }
      chain = frame.slice(frameKey.length).replace(/^ >> /, '')
    } else if (frame.startsWith('@')) return { notHere: true }
    const doc = frameDoc(chain)
    if (!doc) return { notHere: true }
    const fields = readFields(doc).filter((f) => !f.frame)
    const want = norm(loc.label || item.title)
    const labelled = (f) => !want || norm(f.label) === want || norm(f.tick ?? '') === want
    const candidates = [
      loc.id && fields.find((f) => f.el.id === loc.id || f.optionEls?.some((o) => o.id === loc.id)),
      loc.name && fields.find((f) => f.el.getAttribute?.('name') === loc.name),
      loc.path && (() => {
        let at = null
        try {
          at = doc.querySelector(loc.path)
        } catch {
          at = null
        }
        return at && fields.find((f) => f.el === at || f.el.contains?.(at))
      })(),
    ].filter(Boolean)
    // An id a form reuses across its steps names another field on this one: its label must agree.
    const sure = candidates.find(labelled)
    if (sure) return { field: sure }
    const byLabel = fields.filter(labelled)
    if (want && byLabel.length === 1) return { field: byLabel[0] }
    if (want && byLabel.length > 1) return { ambiguous: true }
    return { notHere: true }
  }

  const win = (el) => el.ownerDocument.defaultView
  function setNativeValue(el, value) {
    const w = win(el)
    const proto = el.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    el.focus?.()
    if (setter) setter.call(el, value)
    else el.value = value
    el.dispatchEvent(new w.Event('input', { bubbles: true }))
    el.dispatchEvent(new w.Event('change', { bubbles: true }))
    el.dispatchEvent(new w.Event('blur'))
  }

  function fillRich(el, text) {
    const doc = el.ownerDocument
    el.focus()
    const sel = doc.getSelection?.()
    if (sel) {
      const range = doc.createRange()
      range.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(range)
    }
    let ok = false
    try {
      ok = doc.execCommand?.('insertText', false, text) === true
    } catch {
      ok = false
    }
    if (!ok || clean(el.textContent) !== clean(text)) {
      // An editor that ignores the command: written as paragraphs, then told it changed.
      el.innerHTML = text
        .split(/\n{2,}/)
        .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
        .join('')
      el.dispatchEvent(new (win(el).InputEvent ?? win(el).Event)('input', { bubbles: true }))
    }
  }

  const hasValue = (f) => {
    if (f.kind === 'choice') {
      if (f.native) return f.optionEls.some((o) => o.checked)
      // A dropdown always shows its first option: only a later one is a choice someone made.
      if (f.el.tagName === 'SELECT') return [...f.el.selectedOptions].some((o) => o.index > 0)
      return (f.optionEls ?? []).some((o) => o.getAttribute('aria-checked') === 'true' || o.getAttribute('aria-selected') === 'true')
    }
    if (f.rich) return clean(f.el.textContent).length > 0
    return clean(f.el.value ?? '').length > 0
  }

  function highlight(el, ok) {
    const target = el.ownerDocument.body === el ? el : el.closest('fieldset, [role="radiogroup"], [role="group"]') ?? el
    target.setAttribute(MARK, ok ? 'yes' : 'check')
    target.style.outline = ok ? '2px solid #2563eb' : '2px dashed #d97706'
    target.style.outlineOffset = '2px'
  }

  function clearMarks() {
    for (const { el } of walk(document.body ?? document, '')) {
      if (el.hasAttribute?.(MARK)) {
        el.removeAttribute(MARK)
        el.style.outline = ''
        el.style.outlineOffset = ''
      }
    }
  }

  function pickOptions(options, wanted) {
    const picks = []
    for (const w of wanted) {
      const n = norm(w)
      const i = options.findIndex((o) => norm(o) === n)
      if (i >= 0) {
        picks.push(i)
        continue
      }
      // "Yes" is not "Yes, partly": a near match counts only when it is the only one.
      const near = options.map((o, k) => [norm(o), k]).filter(([o]) => o.startsWith(n) || n.startsWith(o))
      if (near.length !== 1) return null
      picks.push(near[0][1])
    }
    return picks
  }

  // ── Typed fields: a date or number field holds only its own format, and silently drops the rest ──

  const MONTHS = [
    ['jan', 'januar', 'janvier', 'enero'],
    ['feb', 'februar', 'février', 'fevrier', 'febrero'],
    ['mar', 'märz', 'marz', 'mars', 'marzo'],
    ['apr', 'avril', 'abril'],
    ['may', 'mai', 'mayo'],
    ['jun', 'juni', 'juin', 'junio'],
    ['jul', 'juli', 'juillet', 'julio'],
    ['aug', 'août', 'aout', 'agosto'],
    ['sep', 'sept', 'septembre', 'septiembre'],
    ['oct', 'okt', 'octobre', 'octubre'],
    ['nov', 'novembre', 'noviembre'],
    ['dec', 'dez', 'décembre', 'decembre', 'diciembre'],
  ]
  function monthOf(word) {
    const w = word.toLowerCase().replace(/\.$/, '')
    const i = MONTHS.findIndex((names) => names.some((n) => w === n || (w.length >= 3 && n.length >= 3 && (w.startsWith(n) || n.startsWith(w)) && w.slice(0, 3) === n.slice(0, 3))))
    return i < 0 ? null : i + 1
  }
  const pad = (n) => String(n).padStart(2, '0')
  function isoDate(y, m, d) {
    const date = new Date(Date.UTC(y, m - 1, d))
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null
    return `${y}-${pad(m)}-${pad(d)}`
  }

  /** "1 March 2027", "March 1, 2027", "2027-03-01", "15.03.2027" → "2027-03-01"; a guess is never made. */
  function toIsoDate(text) {
    const t = clean(text).replace(/(\d)(st|nd|rd|th)\b/gi, '$1')
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
    if (m) return isoDate(+m[1], +m[2], +m[3])
    m = t.match(/^(\d{1,2})\.?\s+([A-Za-zÀ-ÿ.]+),?\s+(\d{4})$/)
    if (m && monthOf(m[2])) return isoDate(+m[3], monthOf(m[2]), +m[1])
    m = t.match(/^([A-Za-zÀ-ÿ.]+)\s+(\d{1,2}),?\s+(\d{4})$/)
    if (m && monthOf(m[1])) return isoDate(+m[3], monthOf(m[1]), +m[2])
    m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
    if (m) {
      const [a, b] = [+m[1], +m[2]]
      // 15.03.2027 can only be day first; 03/04/2027 could be either, so it is left to the member.
      if (a > 12 && b <= 12) return isoDate(+m[3], b, a)
      if (b > 12 && a <= 12) return isoDate(+m[3], a, b)
      if (a === b) return isoDate(+m[3], a, b)
    }
    return null
  }

  /** "€25,000", "25.000,50 EUR", "1 200" → "25000", "25000.50", "1200"; anything else → null. */
  function toNumber(text) {
    let t = clean(text).replace(/[^\d.,\s'-]/g, '').replace(/[\s']/g, '')
    if (!/\d/.test(t)) return null
    const lastDot = t.lastIndexOf('.')
    const lastComma = t.lastIndexOf(',')
    if (lastDot >= 0 && lastComma >= 0) {
      const dec = lastDot > lastComma ? '.' : ','
      t = t.split(dec === '.' ? ',' : '.').join('').replace(',', '.')
    } else {
      const sep = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : ''
      if (sep) {
        const parts = t.split(sep)
        // Repeated, or one with exactly three digits after it, is a thousands separator.
        const thousands = parts.length > 2 || parts[1].length === 3
        t = thousands ? parts.join('') : parts.join('.')
      }
    }
    return /^-?\d+(\.\d+)?$/.test(t) ? String(Number(t)) : null
  }

  /** The text as the field's own type takes it, or null when it cannot be turned into one. */
  function typedValue(el, text) {
    const type = (el.getAttribute('type') ?? '').toLowerCase()
    if (type === 'date') return toIsoDate(text)
    if (type === 'month') return toIsoDate(text)?.slice(0, 7) ?? (clean(text).match(/^(\d{4})-(\d{2})$/)?.[0] || null)
    if (type === 'number' || type === 'range') return toNumber(text)
    return text
  }

  function fillOne(item, frameKey, opts) {
    const found = findField(item, frameKey)
    if (found.notHere) return { status: 'not-here' }
    if (found.ambiguous) return { status: 'not-sure', note: 'More than one field on this page has this label.' }
    const f = found.field
    if (f.kind === 'upload') return { status: 'by-hand', note: 'A file to upload — add it yourself.' }
    if (f.kind === 'tick') return { status: 'by-hand', note: 'A box that confirms something — tick it yourself.' }
    if (f.kind === 'table') return { status: 'by-hand', note: 'A table — copy the rows in yourself.' }
    if (f.combobox) return { status: 'by-hand', note: 'A list to pick from — choose it yourself.' }
    if (!opts.replace && hasValue(f)) return { status: 'kept', note: 'Already filled in — left as it is.' }
    const v = item.value ?? {}
    if (f.kind === 'choice') {
      const wanted = v.selected ?? (v.text ? [v.text] : [])
      if (!wanted.length) return { status: 'no-answer' }
      const picks = pickOptions(f.options, wanted)
      if (!picks) return { status: 'not-sure', note: `"${wanted.join(', ')}" is not one of the page's options.` }
      if (f.el.tagName === 'SELECT') {
        const real = [...f.el.options].filter((o) => clean(o.textContent) && !/^(please\s+)?(select|choose)\b|^-+$|^…$/i.test(clean(o.textContent)))
        if (f.multiple) {
          for (const o of f.el.options) o.selected = false
          for (const i of picks) real[i].selected = true
          f.el.dispatchEvent(new (win(f.el).Event)('change', { bubbles: true }))
        } else setNativeValue(f.el, real[picks[0]].value)
      } else {
        const els = f.optionEls
        const isOn = (o) => (f.native ? o.checked : o.getAttribute('aria-checked') === 'true' || o.getAttribute('aria-selected') === 'true')
        els.forEach((o, i) => {
          const on = picks.includes(i)
          if (on !== isOn(o) && (on || f.multiple)) o.click()
        })
      }
      // A page that undoes the pick (a script that resets it) is reported, never counted as filled.
      // Only native controls: an ARIA widget may show its state a moment later, after its own render.
      if ((f.native || f.el.tagName === 'SELECT') && !hasValue(f)) {
        highlight(f.el, false)
        return { status: 'not-sure', note: 'The page did not keep this choice — pick it yourself.' }
      }
      highlight(f.el, true)
      return { status: 'filled' }
    }
    const text = v.text ?? ''
    if (!text.trim()) return { status: 'no-answer' }
    if (f.maxLength && text.length > f.maxLength) {
      highlight(f.el, false)
      return { status: 'too-long', note: `The answer has ${text.length} characters; this field takes ${f.maxLength}.` }
    }
    if (f.rich) fillRich(f.el, text)
    else {
      const oneLine = f.kind === 'short' ? text.replace(/\s*\n+\s*/g, ' ') : text
      const value = f.el.tagName === 'INPUT' ? typedValue(f.el, oneLine) : oneLine
      if (value == null) {
        highlight(f.el, false)
        const type = f.el.getAttribute('type')
        return { status: 'not-sure', note: `"${clean(oneLine).slice(0, 60)}" does not fit this ${type === 'number' || type === 'range' ? 'number' : 'date'} field — enter it yourself.` }
      }
      setNativeValue(f.el, value)
    }
    // The browser drops what a field cannot hold (a word in a number field) without an error.
    if (!hasValue(f)) {
      highlight(f.el, false)
      return { status: 'not-sure', note: 'The field did not take the answer — enter it yourself.' }
    }
    highlight(f.el, true)
    return { status: 'filled' }
  }

  function fill(plan, frameKey, opts = {}) {
    watchStep()
    clearMarks()
    const results = {}
    for (const item of plan) {
      try {
        results[item.questionId] = fillOne(item, frameKey ?? '', opts)
      } catch (err) {
        results[item.questionId] = { status: 'not-sure', note: String(err?.message ?? err).slice(0, 200) }
      }
    }
    return results
  }

  globalThis.__anwFormAgent = { version: VERSION, snapshot, fill, clearMarks, readFields, labelOf }
})()
