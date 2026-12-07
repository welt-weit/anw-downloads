// Action Network Worldwide — service worker.
//
// Opens the side panel from the toolbar button, receives the connection from the platform's
// connect page, and keeps the curation shortcuts (right-click a selection, Ctrl/Cmd+Shift+A).
import { canCurate, curationBuilt, getConnection, saveConnection, submitCuration, urls } from './api.js'

const MENU_ID = 'anw-send-selection'
const CONNECT_TTL_MS = 15 * 60 * 1000

chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {})

// Install, start-up and a new connection can all ask for the menu at once. Run one rebuild at a
// time: two overlapping ones each clear the menu and then both create it, and the second create
// fails with a duplicate id.
let menuWork = Promise.resolve()
function setupMenu() {
  if (!curationBuilt()) return menuWork
  menuWork = menuWork
    .then(async () => {
      await chrome.contextMenus.removeAll()
      if (canCurate(await getConnection())) {
        await chrome.contextMenus.create({ id: MENU_ID, title: 'Send selection to curation', contexts: ['selection'] })
      }
    })
    .catch((err) => console.warn('Curation menu:', err?.message ?? err))
  return menuWork
}

chrome.runtime.onInstalled.addListener(setupMenu)
chrome.runtime.onStartup.addListener(setupMenu)
chrome.storage.onChanged.addListener((changes) => {
  if (changes.anwToken || changes.anwScopes) setupMenu()
})

/**
 * The connect page hands over a token through `connect-relay.js`. Taken only from the platform's
 * own connect page, and only for the connection this extension asked for (its one-time nonce).
 */
async function acceptConnection(msg, sender) {
  const { portal } = await urls()
  let from = ''
  try {
    from = new URL(sender.url ?? sender.tab?.url ?? '').origin
  } catch {
    from = ''
  }
  if (from !== portal) return { ok: false, error: 'Not the platform’s connect page.' }
  const { anwPendingConnect } = await chrome.storage.session.get('anwPendingConnect')
  if (!anwPendingConnect || anwPendingConnect.nonce !== msg.nonce || Date.now() - anwPendingConnect.at > CONNECT_TTL_MS) {
    return { ok: false, error: 'This connection was not started from the extension. Start it again from the side panel.' }
  }
  if (typeof msg.token !== 'string' || !msg.token.startsWith('anw_')) return { ok: false, error: 'No token received.' }
  await saveConnection({
    token: msg.token,
    scopes: Array.isArray(msg.scopes) ? msg.scopes.filter((s) => typeof s === 'string') : [],
    expiresAt: typeof msg.expiresAt === 'string' ? msg.expiresAt : null,
    name: typeof msg.name === 'string' ? msg.name : null,
  })
  await chrome.storage.session.remove('anwPendingConnect')
  chrome.runtime.sendMessage({ type: 'anw:connected' }).catch(() => {})
  return { ok: true }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'anw:connect-token') {
    acceptConnection(msg, sender)
      .catch((err) => ({ ok: false, error: `The extension could not save the connection (${err?.message ?? err}).` }))
      .then(sendResponse)
    return true
  }
  if (msg?.type === 'anw:connect-ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version })
    return false
  }
  return false
})

// ── Curation shortcuts ──

async function flash(text, color, revertMs = 2500) {
  await chrome.action.setBadgeBackgroundColor({ color })
  await chrome.action.setBadgeText({ text })
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), revertMs)
}

async function curate(payload) {
  await flash('…', '#a16207', 30000)
  try {
    await submitCuration(payload)
    await flash('✓', '#15803d')
    return { ok: true }
  } catch (err) {
    await flash('!', '#b91c1c', 5000)
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon-128.png',
      title: 'Sending to curation failed',
      message: String(err.message).slice(0, 300),
    })
    return { ok: false, error: err.message }
  }
}

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return
  curate({ text: info.selectionText, sourceUrl: info.pageUrl || tab?.url, note: '' })
})

chrome.commands?.onCommand.addListener(async (command) => {
  if (command !== 'send-selection' || !canCurate(await getConnection())) return
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) return
  let text = ''
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection().toString(),
    })
    text = (result || '').trim()
  } catch {
    text = ''
  }
  curate({ text, sourceUrl: tab.url, note: '' })
})
