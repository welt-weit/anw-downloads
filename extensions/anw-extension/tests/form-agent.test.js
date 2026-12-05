import { describe, expect, it } from 'vitest'
import { locatesOf, pageWith } from './load-agent.js'

const STEP = `
  <ol class="steps"><li>Organisation</li><li aria-current="step">Project</li><li>Budget</li></ol>
  <form>
    <h2>About the project</h2>
    <div class="form-group">
      <label for="title">Project title *</label>
      <input id="title" name="project_title" maxlength="120" value="typed by the member">
    </div>
    <div class="form-group">
      <label for="summary">Summary (max 300 words)</label>
      <textarea id="summary" name="summary" aria-describedby="summary-help" required>A draft</textarea>
      <small id="summary-help">Say what changes, for whom.</small>
    </div>
    <div class="form-group">
      <div class="lbl">Main theme</div>
      <select id="theme" name="theme"><option>Please select</option><option>Climate</option><option>Health</option><option>Education</option></select>
    </div>
    <fieldset>
      <legend>Have you received funding from us before?</legend>
      <label><input type="radio" name="before" value="y"> Yes</label>
      <label><input type="radio" name="before" value="n"> No</label>
    </fieldset>
    <fieldset>
      <legend>Regions</legend>
      <label><input type="checkbox" name="r_africa"> Africa</label>
      <label><input type="checkbox" name="r_asia"> Asia</label>
    </fieldset>
    <h2>Attachments</h2>
    <label for="cv">CV of the project lead</label><input type="file" id="cv">
    <label><input type="checkbox" name="consent"> I confirm the information is correct</label>
    <input type="hidden" name="csrf" value="secret">
    <input type="password" name="pw">
    <button type="submit">Next</button>
  </form>`

describe('snapshot', () => {
  it('draws every kind of field the member sees, in page order, under its section', () => {
    const { agent, document } = pageWith(STEP)
    const snap = agent.snapshot('')
    const box = document.createElement('form')
    box.innerHTML = snap.html
    const sections = [...box.querySelectorAll('section > h2')].map((h) => h.textContent)
    expect(sections).toEqual(['About the project', 'Attachments'])
    expect(box.querySelector('label[for="f1"]').textContent).toBe('Project title')
    expect(box.querySelector('#f1').getAttribute('maxlength')).toBe('120')
    expect(box.querySelector('#f1').hasAttribute('required')).toBe(true)
    expect(box.querySelector('#f2').tagName).toBe('TEXTAREA')
    expect(box.querySelector('#f2').getAttribute('data-maxwords')).toBe('300')
    expect(box.querySelector('#h2').textContent).toBe('Say what changes, for whom.')
    // The dropdown, labelled by the text before it; "Please select" is not an option.
    const theme = box.querySelector('select#f3')
    expect(box.querySelector('label[for="f3"]').textContent).toBe('Main theme')
    expect([...theme.options].map((o) => o.textContent)).toEqual(['Select…', 'Climate', 'Health', 'Education'])
    // Radios are one question, named by the legend.
    const before = box.querySelector('[role="radiogroup"]')
    expect(before.querySelector('span').textContent).toBe('Have you received funding from us before?')
    expect([...before.querySelectorAll('label')].map((l) => l.textContent)).toEqual(['Yes', 'No'])
    // Checkboxes with a name each, sharing a fieldset: one multiple-choice question.
    const regions = box.querySelector('[role="group"]')
    expect(regions.querySelector('span').textContent).toBe('Regions')
    expect(regions.querySelectorAll('input[type="checkbox"]')).toHaveLength(2)
    expect(box.querySelector('input[type="file"]')).not.toBeNull()
    expect(snap.counts).toEqual({ fields: 7, uploads: 1, rich: 0, custom: 0 })
  })

  it('never copies what the member typed, nor hidden or password fields', () => {
    const { agent } = pageWith(STEP)
    const { html } = agent.snapshot('')
    expect(html).not.toContain('typed by the member')
    expect(html).not.toContain('A draft')
    expect(html).not.toContain('secret')
    expect(html).not.toContain('csrf')
    expect(html).not.toMatch(/value=/)
  })

  it('records where each field sits so a fill finds it again', () => {
    const { agent, document } = pageWith(STEP)
    const locs = locatesOf(agent.snapshot('').html, document)
    expect(locs[0]).toEqual({ id: 'title', name: 'project_title', label: 'Project title', path: '#title' })
    expect(locs.every((l) => l.path && l.label)).toBe(true)
  })

  it('reads the step from the step list, and the page title and address without the query', () => {
    const { agent } = pageWith(STEP, { url: 'https://funder.example/apply/2?token=abc' })
    const snap = agent.snapshot('')
    expect(snap.step).toEqual({ current: 2, total: 3, title: 'Project' })
    expect(snap.url).toBe('https://funder.example/apply/2')
    expect(snap.title).toBe('Apply')
  })

  it('reads "Step n of m" from the page text', () => {
    const { agent } = pageWith('<p>Step 3 of 7</p><label for="a">Name</label><input id="a">')
    expect(agent.snapshot('').step).toMatchObject({ current: 3, total: 7 })
  })

  it('keeps a date or number field typed, and draws any other one-line field as text', () => {
    const { agent } = pageWith(`
      <label for="s">Start date</label><input type="date" id="s">
      <label for="n">Staff</label><input type="number" id="n">
      <label for="u">Website</label><input type="url" id="u">`)
    const { html } = agent.snapshot('')
    expect(html).toMatch(/<input type="date" id="[^"]+"[^>]*>/)
    expect(html).toMatch(/<input type="number"/)
    expect(html).not.toMatch(/type="url"/)
  })

  it('skips fields that are hidden, disabled or read-only', () => {
    const { agent } = pageWith(`
      <div hidden><label for="a">Hidden</label><input id="a"></div>
      <div style="display:none"><label for="b">Not shown</label><textarea id="b"></textarea></div>
      <label for="c">Off</label><input id="c" disabled>
      <label for="d">Fixed</label><input id="d" readonly>
      <label for="e">Shown</label><input id="e">`)
    const { html, counts } = agent.snapshot('')
    expect(counts.fields).toBe(1)
    expect(html).toContain('Shown')
  })

  it('reads a rich-text editor as one long answer', () => {
    const { agent, document } = pageWith(`
      <div class="field"><span id="obj-l">Objectives</span>
        <div contenteditable="true" aria-labelledby="obj-l"><p>one</p><p>two</p></div></div>`)
    const snap = agent.snapshot('')
    expect(snap.counts.rich).toBe(1)
    const box = document.createElement('div')
    box.innerHTML = snap.html
    expect(box.querySelectorAll('textarea')).toHaveLength(1)
    expect(box.querySelector('label').textContent).toBe('Objectives')
  })

  it('reads custom radio groups, checkboxes and listboxes built from ARIA roles', () => {
    const { agent, document } = pageWith(`
      <div role="radiogroup" aria-label="Organisation type">
        <div role="radio" aria-checked="false">NGO</div><div role="radio" aria-checked="false">Company</div>
      </div>
      <div role="group" aria-label="Languages">
        <span role="checkbox" aria-checked="false">English</span><span role="checkbox" aria-checked="false">French</span>
      </div>
      <div role="switch" aria-checked="false" aria-label="Send me updates"></div>
      <ul role="listbox" aria-label="Country"><li role="option">Kenya</li><li role="option">Ghana</li></ul>`)
    const snap = agent.snapshot('')
    const box = document.createElement('div')
    box.innerHTML = snap.html
    expect(snap.counts.custom).toBe(4)
    const groups = [...box.querySelectorAll('[role="radiogroup"], [role="group"]')]
    expect(groups.map((g) => g.querySelector('span').textContent)).toEqual(['Organisation type', 'Languages', 'Country'])
    // A lone switch is one box to tick, named by its own words.
    expect(box.querySelector('section > input[type="checkbox"] + label').textContent).toBe('Send me updates')
  })

  it('reads a table of inputs as a table with its columns', () => {
    const { agent, document } = pageWith(`
      <table><caption>Budget</caption>
        <thead><tr><th>Item</th><th>Amount</th></tr></thead>
        <tbody><tr><td><input name="i1"></td><td><input name="a1"></td></tr></tbody></table>`)
    const box = document.createElement('div')
    box.innerHTML = agent.snapshot('').html
    const t = box.querySelector('[data-anw-kind="table"]')
    expect(t.getAttribute('data-anw-title')).toBe('Budget')
    expect(JSON.parse(t.getAttribute('data-anw-columns'))).toEqual(['Item', 'Amount'])
    expect(box.querySelectorAll('input')).toHaveLength(0)
  })

  it('reads fields inside an open shadow root', () => {
    const { agent, document } = pageWith('<div id="host"></div>')
    const root = document.getElementById('host').attachShadow({ mode: 'open' })
    root.innerHTML = '<label for="s">Inside the shadow</label><input id="s">'
    expect(agent.snapshot('').html).toContain('Inside the shadow')
  })

  it('escapes what it copies from the page', () => {
    const { agent } = pageWith('<label for="x">Budget &lt;img src=x onerror=alert(1)&gt; "quoted"</label><input id="x">')
    const { html } = agent.snapshot('')
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})

describe('fill', () => {
  const plan = (rows) => rows.map((r, i) => ({ questionId: `q${i + 1}`, ...r }))

  it('fills text fields, dropdowns, radios and checkboxes and marks each', () => {
    const { agent, document } = pageWith(STEP)
    document.getElementById('title').value = ''
    document.getElementById('summary').value = ''
    const events = []
    document.getElementById('title').addEventListener('input', () => events.push('input'))
    document.getElementById('title').addEventListener('change', () => events.push('change'))
    const res = agent.fill(
      plan([
        { title: 'Project title', locate: { id: 'title', label: 'Project title' }, value: { text: 'Clean water\nfor all' } },
        { title: 'Summary', locate: { name: 'summary', label: 'Summary (max 300 words)' }, value: { text: 'Para one.\n\nPara two.' } },
        { title: 'Main theme', locate: { id: 'theme', label: 'Main theme' }, value: { selected: ['Health'] } },
        { title: 'Have you received funding from us before?', value: { selected: ['No'] } },
        { title: 'Regions', value: { selected: ['Africa', 'Asia'] } },
      ]),
      '',
    )
    expect(Object.values(res).map((r) => r.status)).toEqual(['filled', 'filled', 'filled', 'filled', 'filled'])
    // A one-line field gets one line.
    expect(document.getElementById('title').value).toBe('Clean water for all')
    expect(events).toEqual(['input', 'change'])
    expect(document.getElementById('summary').value).toBe('Para one.\n\nPara two.')
    expect(document.getElementById('theme').value).toBe('Health')
    expect(document.querySelector('input[value="n"]').checked).toBe(true)
    expect(document.querySelector('input[name="r_africa"]').checked).toBe(true)
    expect(document.querySelector('input[name="r_asia"]').checked).toBe(true)
    expect(document.getElementById('title').getAttribute('data-anw-filled')).toBe('yes')
  })

  it('leaves what is already typed unless asked to replace it', () => {
    const { agent, document } = pageWith(STEP)
    const item = plan([{ title: 'Project title', locate: { id: 'title', label: 'Project title' }, value: { text: 'New' } }])
    expect(agent.fill(item, '').q1.status).toBe('kept')
    expect(document.getElementById('title').value).toBe('typed by the member')
    expect(agent.fill(item, '', { replace: true }).q1.status).toBe('filled')
    expect(document.getElementById('title').value).toBe('New')
  })

  it('never fills uploads, confirmation boxes, tables or custom pick lists', () => {
    const { agent } = pageWith(`${STEP}
      <table><caption>Budget</caption><thead><tr><th>Item</th><th>Amount</th></tr></thead>
        <tbody><tr><td><input></td><td><input></td></tr></tbody></table>
      <div role="combobox" aria-label="Partner country" aria-controls="lst"></div><ul id="lst"><li role="option">Kenya</li></ul>`)
    const res = agent.fill(
      plan([
        { title: 'CV of the project lead', value: { text: 'x' } },
        { title: 'I confirm the information is correct', value: { text: 'yes' } },
        { title: 'Budget', value: { rows: [] } },
        { title: 'Partner country', value: { selected: ['Kenya'] } },
      ]),
      '',
    )
    expect(Object.values(res).map((r) => r.status)).toEqual(['by-hand', 'by-hand', 'by-hand', 'by-hand'])
  })

  it('refuses an answer longer than the field takes, and marks the field to check', () => {
    const { agent, document } = pageWith('<label for="a">Name</label><input id="a" maxlength="5">')
    const res = agent.fill(plan([{ title: 'Name', value: { text: 'Too long here' } }]), '')
    expect(res.q1.status).toBe('too-long')
    expect(document.getElementById('a').value).toBe('')
    expect(document.getElementById('a').getAttribute('data-anw-filled')).toBe('check')
  })

  it('writes dates and amounts the way date and number fields take them', () => {
    const { agent, document } = pageWith(`
      <label for="d1">Start</label><input type="date" id="d1">
      <label for="d2">End</label><input type="date" id="d2">
      <label for="d3">Report</label><input type="date" id="d3">
      <label for="m">Month</label><input type="month" id="m">
      <label for="n1">Amount</label><input type="number" id="n1">
      <label for="n2">Share</label><input type="number" id="n2">
      <label for="n3">People</label><input type="number" id="n3">`)
    const res = agent.fill(
      plan([
        { title: 'Start', value: { text: '1 March 2027' } },
        { title: 'End', value: { text: 'December 31st, 2027' } },
        { title: 'Report', value: { text: '15.03.2028' } },
        { title: 'Month', value: { text: '1 Juni 2027' } },
        { title: 'Amount', value: { text: '€25,000' } },
        { title: 'Share', value: { text: '12.500,50 EUR' } },
        { title: 'People', value: { text: '1 200' } },
      ]),
      '',
    )
    expect(Object.values(res).map((r) => r.status)).toEqual(Array(7).fill('filled'))
    expect(['d1', 'd2', 'd3', 'm', 'n1', 'n2', 'n3'].map((id) => document.getElementById(id).value)).toEqual([
      '2027-03-01',
      '2027-12-31',
      '2028-03-15',
      '2027-06',
      '25000',
      '12500.5',
      '1200',
    ])
  })

  it('never reports a date or number filled when the field could not take it', () => {
    const { agent, document } = pageWith(`
      <label for="d">Start</label><input type="date" id="d">
      <label for="d2">Due</label><input type="date" id="d2">
      <label for="n">Amount</label><input type="number" id="n">`)
    const res = agent.fill(
      plan([
        { title: 'Start', value: { text: 'early next year' } },
        // 03/04 is March 4th or April 3rd: not guessed.
        { title: 'Due', value: { text: '03/04/2027' } },
        { title: 'Amount', value: { text: 'about half the budget' } },
      ]),
      '',
    )
    expect(Object.values(res).map((r) => r.status)).toEqual(['not-sure', 'not-sure', 'not-sure'])
    expect(res.q1.note).toMatch(/date field/)
    expect(res.q3.note).toMatch(/number field/)
    expect(document.getElementById('d').value).toBe('')
    expect(document.getElementById('n').getAttribute('data-anw-filled')).toBe('check')
  })

  it('reports a native choice the page undid', () => {
    const { agent, document } = pageWith(`<label for="c">Country</label>
      <select id="c"><option value="">Select</option><option value="ke">Kenya</option></select>`)
    document.getElementById('c').addEventListener('change', (e) => {
      e.target.value = ''
    })
    expect(agent.fill(plan([{ title: 'Country', value: { selected: ['Kenya'] } }]), '').q1.status).toBe('not-sure')
  })

  it('does not guess between options that only nearly match', () => {
    const { agent } = pageWith(`<fieldset><legend>Ready?</legend>
      <label><input type="radio" name="r"> Yes, fully</label><label><input type="radio" name="r"> Yes, partly</label></fieldset>`)
    expect(agent.fill(plan([{ title: 'Ready?', value: { selected: ['Yes'] } }]), '').q1.status).toBe('not-sure')
  })

  it('takes a unique near match ("Yes" for "Yes, we have")', () => {
    const { agent, document } = pageWith(`<fieldset><legend>Ready?</legend>
      <label><input type="radio" name="r" value="1"> Yes, we have</label><label><input type="radio" name="r" value="0"> No</label></fieldset>`)
    expect(agent.fill(plan([{ title: 'Ready?', value: { selected: ['Yes'] } }]), '').q1.status).toBe('filled')
    expect(document.querySelector('input[value="1"]').checked).toBe(true)
  })

  it('reports a question that is not on this step, and one whose label is on two fields', () => {
    const { agent } = pageWith('<label for="a">Name</label><input id="a"><label for="b">Name</label><input id="b">')
    const res = agent.fill(
      plan([
        { title: 'Budget narrative', value: { text: 'x' } },
        { title: 'Name', value: { text: 'x' } },
      ]),
      '',
    )
    expect(res.q1.status).toBe('not-here')
    expect(res.q2.status).toBe('not-sure')
  })

  it('does not trust an id the form reuses for another field on a later step', () => {
    const { agent, document } = pageWith('<label for="field_1">Budget total</label><input id="field_1">')
    const res = agent.fill(plan([{ title: 'Project title', locate: { id: 'field_1', label: 'Project title' }, value: { text: 'x' } }]), '')
    expect(res.q1.status).toBe('not-here')
    expect(document.getElementById('field_1').value).toBe('')
  })

  it('finds a field by its label when the page renamed its id', () => {
    const { agent, document } = pageWith('<label for="new-id">Project title</label><input id="new-id">')
    const res = agent.fill(plan([{ title: 'Project title', locate: { id: 'old-id', label: 'Project title' }, value: { text: 'x' } }]), '')
    expect(res.q1.status).toBe('filled')
    expect(document.getElementById('new-id').value).toBe('x')
  })

  it('writes into a rich-text editor as paragraphs', () => {
    const { agent, document } = pageWith('<span id="l">Objectives</span><div contenteditable="true" aria-labelledby="l"></div>')
    const res = agent.fill(plan([{ title: 'Objectives', value: { text: 'One.\n\nTwo.' } }]), '')
    expect(res.q1.status).toBe('filled')
    expect(document.querySelector('[contenteditable]').innerHTML).toBe('<p>One.</p><p>Two.</p>')
  })

  it('clicks ARIA radios and checkboxes the way the member would', () => {
    const { agent, document } = pageWith(`
      <div role="radiogroup" aria-label="Organisation type">
        <div role="radio" aria-checked="false" id="ngo">NGO</div><div role="radio" aria-checked="false" id="co">Company</div></div>`)
    for (const r of document.querySelectorAll('[role="radio"]'))
      r.addEventListener('click', () => {
        for (const o of document.querySelectorAll('[role="radio"]')) o.setAttribute('aria-checked', String(o === r))
      })
    expect(agent.fill(plan([{ title: 'Organisation type', value: { selected: ['Company'] } }]), '').q1.status).toBe('filled')
    expect(document.getElementById('co').getAttribute('aria-checked')).toBe('true')
  })

  it('leaves questions of another frame to that frame', () => {
    const { agent } = pageWith('<label for="a">Name</label><input id="a">')
    const res = agent.fill(plan([{ title: 'Name', locate: { label: 'Name', frame: '@https://other.example' }, value: { text: 'x' } }]), '')
    expect(res.q1.status).toBe('not-here')
  })

  it('clears its marks before each fill', () => {
    const { agent, document } = pageWith('<label for="a">Name</label><input id="a">')
    agent.fill(plan([{ title: 'Name', value: { text: 'x' } }]), '')
    agent.clearMarks()
    expect(document.getElementById('a').hasAttribute('data-anw-filled')).toBe(false)
    expect(document.getElementById('a').style.outline).toBe('')
  })
})
