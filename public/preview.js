const storageLimit = 256 * 1024
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ')

// Runs inside the opaque-origin iframe, before any generated code.
function startRuntime(channel, initial, limit) {
  const records = new Map(initial)
  const send = (kind, fields) => parent.postMessage({ channel, kind, ...fields }, '*')
  const storage = {
    get length() { return records.size },
    key(index) { return Array.from(records.keys())[Number(index) >>> 0] ?? null },
    getItem(key) { return records.get(String(key)) ?? null },
    setItem(key, value) {
      key = String(key)
      value = String(value)
      if (records.get(key) === value) return
      const next = new Map(records)
      next.set(key, value)
      if (JSON.stringify([...next]).length > limit) {
        throw new DOMException('This app’s local storage is full.', 'QuotaExceededError')
      }
      records.set(key, value)
      send('set', { key, value })
    },
    removeItem(key) {
      key = String(key)
      records.delete(key)
      send('remove', { key })
    },
    clear() {
      records.clear()
      send('clear', {})
    },
  }
  const shim = new Proxy(Object.create(null), {
    get(_, key) {
      if (Object.hasOwn(storage, key)) return storage[key]
      if (key === Symbol.toStringTag) return 'Storage'
      return records.get(key)
    },
    set(_, key, value) { storage.setItem(key, value); return true },
    deleteProperty(_, key) { storage.removeItem(key); return true },
    has(_, key) { return Object.hasOwn(storage, key) || records.has(key) },
    ownKeys() { return [...records.keys()] },
    getOwnPropertyDescriptor(_, key) {
      if (records.has(key)) {
        return { value: records.get(key), writable: true, configurable: true, enumerable: true }
      }
    },
  })
  Object.defineProperty(window, 'localStorage', { value: shim })
  window.addEventListener('error', event => {
    if (event.message) send('error', { message: String(event.message).slice(0, 500) })
  })
  window.addEventListener('unhandledrejection', event => {
    send('error', { message: String(event.reason?.message || event.reason).slice(0, 500) })
  })
}

function readRecords(key) {
  const raw = localStorage.getItem(key)
  if (!raw) return new Map()
  if (raw.length > storageLimit) throw new Error('App storage exceeds its limit.')
  const entries = JSON.parse(raw)
  if (!Array.isArray(entries) || !entries.every(pair =>
    Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')
  )) throw new Error('Unreadable app storage.')
  return new Map(entries)
}

function inlineValue(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

export function mountPreview(container, { html, projectId, onError, scope = 'workspace' }) {
  const namespace = scope === 'published' ? 'published' : 'workspace'
  const storageKey = 'forma:app-data:v1:' + namespace + ':' + projectId
  const channel = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  const report = message => onError?.(message)
  let initial = []
  try {
    initial = [...readRecords(storageKey)]
  } catch {
    report('浏览器无法读取此应用的已保存数据。')
  }

  const frame = document.createElement('iframe')
  // Form controls need submit events; CSP form-action blocks outbound submissions.
  frame.setAttribute('sandbox', 'allow-scripts allow-forms')
  frame.referrerPolicy = 'no-referrer'
  frame.title = '应用预览'
  Object.assign(frame.style, { display: 'block', width: '100%', height: '100%', border: '0', background: '#fff' })

  function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== 'null') return
    const data = event.data
    if (!data || data.channel !== channel) return
    if (data.kind === 'error') {
      if (typeof data.message === 'string') report(data.message.slice(0, 500))
      return
    }
    if (!['set', 'remove', 'clear'].includes(data.kind)) return
    if (data.kind !== 'clear' && (typeof data.key !== 'string' || data.key.length > storageLimit)) return
    if (data.kind === 'set' && (typeof data.value !== 'string' || data.value.length > storageLimit)) return
    try {
      if (data.kind === 'clear') {
        localStorage.removeItem(storageKey)
        return
      }
      const records = readRecords(storageKey)
      if (data.kind === 'set') records.set(data.key, data.value)
      else records.delete(data.key)
      const raw = JSON.stringify([...records])
      if (raw.length > storageLimit) throw new Error('Storage limit reached.')
      localStorage.setItem(storageKey, raw)
    } catch {
      report('浏览器未能保存此次更改，请检查本地存储空间和权限。')
    }
  }

  // The trusted prefix is parsed first even when the model omits a head or doctype.
  const args = [channel, initial, storageLimit].map(inlineValue).join(',')
  frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<meta name="referrer" content="no-referrer">' +
    '<script>(' + startRuntime.toString() + ')(' + args + ')<\/script>' + html
  window.addEventListener('message', receive)
  container.replaceChildren(frame)
  return () => {
    window.removeEventListener('message', receive)
    frame.remove()
  }
}
