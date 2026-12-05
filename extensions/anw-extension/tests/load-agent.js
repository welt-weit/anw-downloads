// Loads form-agent.js into a test page, the way the extension injects it into a funder's page.
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const AGENT = readFileSync(new URL('../form-agent.js', import.meta.url), 'utf8')

/** A page at `url` holding `body`, with the agent injected. Returns { window, document, agent }. */
export function pageWith(body, { url = 'https://funder.example/apply/step', title = 'Apply' } = {}) {
  const dom = new JSDOM(`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  })
  const { window } = dom
  // Browsers have CSS.escape; the test DOM does not.
  window.CSS = { escape: (s) => String(s).replace(/[^\w-]/g, (c) => `\\${c}`) }
  window.eval(AGENT)
  return { window, document: window.document, agent: window.__anwFormAgent }
}

/** The fields the snapshot drew, read back the way the API reads them: their locates, by label. */
export function locatesOf(html, document) {
  const box = document.createElement('div')
  box.innerHTML = html
  return [...box.querySelectorAll('[data-anw-locate]')].map((el) => JSON.parse(el.getAttribute('data-anw-locate')))
}
