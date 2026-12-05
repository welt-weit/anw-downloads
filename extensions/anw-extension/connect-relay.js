// Action Network Worldwide — on the platform's connect page only.
//
// The page cannot talk to an extension it does not know the id of, so this script stands between
// them: it tells the page the extension is installed, and passes the connection the member allowed
// to the extension. It accepts messages from this page's own window and origin, nothing else.
;(() => {
  if (window.__anwConnectRelay) return
  window.__anwConnectRelay = true
  const origin = window.location.origin
  const say = (data) => window.postMessage({ source: 'anw-extension', ...data }, origin)

  // After the extension is updated or reloaded, this copy of the relay is cut off from it and
  // every call throws. The page must still get an answer, never wait for one that cannot come.
  const ask = (message, onReply) => {
    try {
      chrome.runtime.sendMessage(message, (reply) => {
        const failed = chrome.runtime.lastError
        onReply(failed ? null : reply, failed?.message ?? null)
      })
    } catch (err) {
      onReply(null, String(err?.message ?? err))
    }
  }
  const gone = 'The extension was updated. Reload this page and try again.'

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== origin) return
    const data = event.data
    if (!data || data.source !== 'anw-connect-page') return
    if (data.type === 'hello') {
      ask({ type: 'anw:connect-ping' }, (reply) => {
        // A relay that cannot reach its extension stays silent: the page then says it is missing.
        if (reply) say({ type: 'ready', version: reply.version ?? null })
      })
    } else if (data.type === 'token') {
      ask(
        { type: 'anw:connect-token', nonce: data.nonce, token: data.token, scopes: data.scopes, expiresAt: data.expiresAt, name: data.name },
        (reply, failed) => say({ type: 'connected', ok: !!reply?.ok, error: reply?.error ?? (failed ? gone : null) }),
      )
    }
  })
  // The page may already be waiting.
  try {
    say({ type: 'ready', version: chrome.runtime.getManifest().version })
  } catch {
    /* cut off from the extension: say nothing */
  }
})()
