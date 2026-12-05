import { describe, expect, it } from 'vitest'
import { detailFor, detailForKey, docText, docValue, fillPlan, placeUnknownDetails } from '../api.js'
import {
  groupFillResults,
  mergeFillResults,
  mergeSnapshots,
  nextFormSteps,
  rowsFromRead,
  stepLabel,
  stepNumber,
  stepSignature,
} from '../form-steps.js'

describe('mergeSnapshots', () => {
  it('puts the top page first and joins every frame into one snapshot form', () => {
    const merged = mergeSnapshots([
      { top: false, html: '<b>frame</b>', url: 'https://forms.example/x', counts: { fields: 1, rich: 1 }, step: {} },
      {
        top: true,
        html: '<b>top</b>',
        url: 'https://funder.example/apply',
        title: 'Apply',
        counts: { fields: 2 },
        step: { current: 2, total: 5, title: 'Project' },
        otherFrames: ['https://forms.example', 'https://video.example'],
      },
    ])
    expect(merged.html).toBe('<form data-anw-snapshot="1"><b>top</b><b>frame</b></form>')
    expect(merged.counts).toEqual({ fields: 3, uploads: 0, rich: 1, custom: 0 })
    expect(merged.step).toEqual({ current: 2, total: 5, title: 'Project' })
    expect(merged.title).toBe('Apply')
    // A frame read on its own is not "unread".
    expect(merged.unreadFrames).toEqual(['https://video.example'])
  })

  it('takes the step title from a frame when the top page only counts', () => {
    const merged = mergeSnapshots([
      { top: true, url: 'https://a.example/', step: { current: 1, total: 2, title: '' } },
      { top: false, url: 'https://a.example/f', step: { current: null, title: 'Budget' } },
    ])
    expect(merged.step).toEqual({ current: 1, total: 2, title: 'Budget' })
  })
})

describe('stepSignature', () => {
  const field = (label, path = 'form > input') =>
    `<input data-anw-locate="${JSON.stringify({ label, path }).replace(/"/g, '&quot;')}">`
  const snap = (labels, step = { current: 1, title: 'About you' }) => ({ html: labels.map((l) => field(l)).join(''), step })

  it('is the same step whatever the member typed or where the fields moved', () => {
    const a = snap(['Name', 'Country'])
    const b = { ...snap(['Name', 'Country']), html: field('Name', 'div > form > input') + field('Country', 'x') }
    expect(stepSignature(a)).toBe(stepSignature(b))
  })

  it('tells a step swapped in place from the one read', () => {
    expect(stepSignature(snap(['Name', 'Country']))).not.toBe(stepSignature(snap(['Budget', 'Work plan'])))
    expect(stepSignature(snap(['Name']))).not.toBe(stepSignature(snap(['Name'], { current: 2, title: 'About you' })))
  })

  it('counts a choice once, not once per option', () => {
    const choice = { html: field('Type') + field('Type') + field('Type'), step: {} }
    expect(JSON.parse(stepSignature(choice))[2]).toEqual(['Type'])
  })
})

describe('step numbering', () => {
  it("uses the page's own counter, else one after what was read", () => {
    expect(stepNumber({ current: 4 }, { read: 1 })).toBe(4)
    expect(stepNumber({ current: null }, { read: 2 })).toBe(3)
    expect(stepNumber(null, null)).toBe(1)
  })

  it('labels a step with its title when it has one', () => {
    expect(stepLabel(2, { title: ' Budget ' })).toBe('Step 2 — Budget')
    expect(stepLabel(3, {})).toBe('Step 3')
  })

  it('moves forward, never back, and closes at the total', () => {
    expect(nextFormSteps({ read: 3, total: 5 }, 2, {})).toEqual({ read: 3, total: 5 })
    expect(nextFormSteps({ read: 1 }, 2, { total: 4 })).toEqual({ read: 2, total: 4 })
    expect(nextFormSteps(null, 1, {})).toEqual({ read: 1, more: true })
    // A page that says "step 6 of 5" does not make read > total.
    expect(nextFormSteps({ read: 5, total: 5 }, 6, { total: 5 })).toEqual({ read: 5, total: 6 })
  })
})

describe('rowsFromRead', () => {
  it('keeps the import fields and gives a question without a part the step label', () => {
    const rows = rowsFromRead(
      [
        { title: 'A', part: 'About', ref: '1', kind: 'text', locate: { id: 'a' }, extra: 'dropped', limitValue: null },
        { title: 'B', kind: 'choice', options: ['x', 'y'] },
      ],
      'Step 2 — Project',
    )
    expect(rows).toEqual([
      { title: 'A', part: 'About', ref: '1', kind: 'text', locate: { id: 'a' } },
      { title: 'B', kind: 'choice', options: ['x', 'y'], step: 'Step 2 — Project' },
    ])
  })
})

describe('fill results', () => {
  it('keeps, per question, the frame that got furthest', () => {
    const merged = mergeFillResults([
      { q1: { status: 'not-here' }, q2: { status: 'kept' } },
      { q1: { status: 'filled' }, q2: { status: 'not-here' } },
    ])
    expect(merged).toEqual({ q1: { status: 'filled' }, q2: { status: 'kept' } })
  })

  it('groups results by what the member does next and leaves out other steps', () => {
    const plan = [
      { questionId: 'a', title: 'A' },
      { questionId: 'b', title: 'B' },
      { questionId: 'c', title: 'C' },
      { questionId: 'd', title: 'D', skip: 'not-done' },
      { questionId: 'e', title: 'E' },
      { questionId: 'f', title: 'F' },
    ]
    const g = groupFillResults(plan, {
      a: { status: 'filled' },
      b: { status: 'too-long', note: 'n' },
      c: { status: 'by-hand', note: 'upload' },
      d: { status: 'no-answer' },
      e: { status: 'not-here' },
      f: { status: 'kept', note: 'k' },
    })
    expect(g.filled.map((r) => r.title)).toEqual(['A'])
    expect(g.check).toEqual([{ title: 'B', note: 'n' }])
    expect(g.byHand.map((r) => r.title)).toEqual(['C'])
    expect(g.kept.map((r) => r.title)).toEqual(['F'])
    expect(g.notAnswered).toEqual([{ title: 'D', note: 'The answer is not marked done yet.' }])
  })
})

const p = (text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })
const doc = (...content) => ({ type: 'doc', content })

describe('docText', () => {
  it('writes paragraphs apart and list items line by line', () => {
    const d = doc(
      p('Intro.'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('one')] }, { type: 'listItem', content: [p('two')] }] },
      { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p('three')] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] },
    )
    expect(docText(d)).toBe('Intro.\n\n- one\n- two\n\n3. three\n\na\nb')
  })

  it('reads nothing from nothing', () => {
    expect(docText(null)).toBe('')
    expect(docText(doc(p('')))).toBe('')
  })
})

describe('fillPlan', () => {
  const answer = (content, status = 'accepted') => [{ kind: 'answer', status, archived: false, content }]
  const form = {
    questions: [
      { id: '1', title: 'Summary', answerType: 'text', answers: answer(doc(p('Done text'))), funderField: { locate: { id: 's' } } },
      { id: '2', title: 'Draft', answerType: 'text', answers: answer(doc(p('Not yet')), 'draft') },
      { id: '3', title: 'Theme', answerType: 'choice', answers: answer({ ...doc(), attrs: { answer: { selected: ['Health'] } } }) },
      { id: '4', title: 'Budget', answerType: 'budget', answers: [] },
      { id: '5', title: 'Unanswered', answerType: 'text', answers: [] },
      { id: '6', title: 'Rows', answerType: 'table', answers: answer({ ...doc(), attrs: { answer: { rows: [['a']] } } }) },
    ],
  }

  it('sends done answers, skips the platform-only kinds and says why others are empty', () => {
    const plan = fillPlan(form)
    expect(plan.map((x) => x.questionId)).toEqual(['1', '2', '3', '5', '6'])
    expect(plan[0]).toMatchObject({ value: { text: 'Done text' }, locate: { id: 's' }, done: true })
    expect(plan[1]).toMatchObject({ value: null, skip: 'not-done' })
    expect(plan[2].value).toEqual({ selected: ['Health'] })
    expect(plan[3]).toMatchObject({ value: null, skip: 'no-answer' })
    expect(plan[4]).toMatchObject({ value: { rows: [['a']] }, skip: 'table' })
  })

  it('includes answers not marked done when asked', () => {
    expect(fillPlan(form, { includeNotDone: true })[1].value).toEqual({ text: 'Not yet' })
  })

  it('finds a choice value on a node inside the document too', () => {
    expect(docValue(doc({ type: 'choiceAnswer', attrs: { answer: { selected: ['x'] } } }))).toEqual({ selected: ['x'] })
  })
})

// The applicant's details, typed in from the organization's profile (owner, 2026-12-04). Made-up data.
describe('details from the profile', () => {
  const details = {
    participantId: 'p1',
    name: 'Example Org',
    legalName: 'Example Org e.V.',
    country: 'DE',
    registrationNumber: 'VR 00000',
    website: 'https://example.org',
    identifiers: [{ type: 'PIC', value: '999999999' }],
    address: 'Example Street 1\n00000 Example City',
    email: 'office@example.org',
    financeWithheld: false,
  }
  const q = (id, title) => ({ id, title, answerType: 'portal', funderField: { kind: 'details', locate: { id } }, answers: [] })
  const form = {
    questions: [
      q('n', 'Name of the organisation'),
      q('l', 'Legal name'),
      q('a', 'Postal address'),
      q('e', 'E-mail address'),
      q('c', 'Country'),
      q('r', 'Registration number'),
      q('pic', 'PIC'),
      q('w', 'Website'),
      q('i', 'IBAN'),
      q('t', 'Telephone'),
      q('z', 'Postcode'),
      q('cp', 'Contact person'),
      { id: 'other', title: 'Other portal item', answerType: 'portal', funderField: { kind: 'other' }, answers: [] },
    ],
  }
  const byId = (plan) => Object.fromEntries(plan.map((x) => [x.questionId, x]))

  it('fills what the profile holds and never bank details or a phone', () => {
    const p = byId(fillPlan(form, { details }))
    expect(p.n.value).toEqual({ text: 'Example Org' })
    expect(p.l.value).toEqual({ text: 'Example Org e.V.' })
    expect(p.a.value).toEqual({ text: 'Example Street 1\n00000 Example City' })
    expect(p.e.value).toEqual({ text: 'office@example.org' })
    expect(p.c.value).toEqual({ text: 'Germany' })
    expect(p.r.value).toEqual({ text: 'VR 00000' })
    expect(p.pic.value).toEqual({ text: '999999999' })
    expect(p.w.value).toEqual({ text: 'https://example.org' })
    for (const id of ['i', 't', 'z', 'cp']) expect(p[id]).toMatchObject({ value: null, skip: 'detail' })
    expect(p.i.note).toMatch(/Bank details are never filled/)
    expect(p.other).toBeUndefined()
  })

  it('matches a funder id named with punctuation, as plain text', () => {
    const withVat = { ...details, identifiers: [{ type: 'VAT no. (EU)', value: 'XX000' }, { type: '(', value: 'never' }] }
    const p = byId(fillPlan({ questions: [q('v', 'VAT no. (EU):'), q('x', 'Something else')] }, { details: withVat }))
    expect(p.v.value).toEqual({ text: 'XX000' })
    expect(p.x.value).toBeNull()
  })

  it('reads German and French labels, compounds included, and names the country in that language', () => {
    const text = (title) => detailFor(title, details).value?.text ?? null
    expect(text('Name der Organisation')).toBe('Example Org')
    expect(text('Organisationsname (offizielle Bezeichnung)')).toBe('Example Org e.V.')
    expect(text('Anschrift')).toBe(details.address)
    expect(text('E-Mail-Adresse')).toBe('office@example.org')
    expect(text('Registernummer')).toBe('VR 00000')
    expect(text('Land')).toBe('Deutschland')
    expect(text('Pays')).toBe('Allemagne')
    expect(text('Country / State')).toBe('Germany')
    expect(text('Raison sociale')).toBe('Example Org e.V.')
    expect(text('Courriel')).toBe('office@example.org')
    for (const never of ['Telefonnummer', 'Bankverbindung (IBAN)', 'Ansprechpartner/in', 'Vorname', 'Téléphone', 'Bundesland', 'Landkreis', 'Straße und Hausnummer', 'Code postal'])
      expect(text(never)).toBeNull()
  })

  it('asks the platform only for labels no rule placed, and fills them by the same rules', async () => {
    const plan = fillPlan(
      { questions: [q('n', 'Name of the organisation'), q('x', 'Denominazione dell’ente'), q('y', 'Codice IBAN'), q('u', 'Something odd')] },
      { details },
    )
    const asked = []
    const classify = async (ws, labels) => {
      asked.push(ws, labels)
      return ['legalName', 'none']
    }
    const p = byId(await placeUnknownDetails('ws-1', plan, details, classify))
    // "IBAN" is placed by the rules already, so only the two unknown labels travel.
    expect(asked).toEqual(['ws-1', ['Denominazione dell’ente', 'Something odd']])
    expect(p.n.value).toEqual({ text: 'Example Org' })
    expect(p.x).toMatchObject({ value: { text: 'Example Org e.V.' } })
    expect(p.x.skip).toBeUndefined()
    expect(p.y.note).toMatch(/Bank details are never filled/)
    expect(p.u).toMatchObject({ value: null, skip: 'detail', unplaced: true })
  })

  it('keeps the plan as it was when the platform cannot answer', async () => {
    const plan = fillPlan({ questions: [q('u', 'Something odd')] }, { details })
    const failing = async () => {
      throw new Error('offline')
    }
    expect(await placeUnknownDetails('ws-1', plan, details, failing)).toEqual(plan)
    expect(await placeUnknownDetails('ws-1', plan, details, async () => null)).toEqual(plan)
  })

  it('a key never yields bank details, a phone or a guessed identifier', () => {
    for (const key of ['bank', 'phone', 'person', 'addressPart', 'identifier', 'none', 'nonsense'])
      expect(detailForKey(key, details).value).toBeNull()
  })

  it('without the details (or for another portal item) fills nothing', () => {
    expect(fillPlan(form).length).toBe(0)
  })

  it('says why the address is missing when finances are withheld', () => {
    const p = byId(fillPlan(form, { details: { ...details, address: null, email: null, financeWithheld: true } }))
    expect(p.a).toMatchObject({ value: null, skip: 'detail' })
    expect(p.a.note).toMatch(/finances/)
  })

  it('lists a missing detail under "Do these yourself"', () => {
    const plan = fillPlan(form, { details })
    const groups = groupFillResults(plan, { i: { status: 'no-answer' }, n: { status: 'filled' } })
    expect(groups.byHand.map((r) => r.title)).toEqual(['IBAN'])
    expect(groups.byHand[0].note).toMatch(/Bank/)
    expect(groups.filled.map((r) => r.title)).toEqual(['Name of the organisation'])
  })
})
