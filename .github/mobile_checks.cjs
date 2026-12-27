const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
async function checkWorker() {
  const listeners = {}
  const opened = []
  let pages = []
  const self = {
    location: { origin: 'https://test.invalid' },
    addEventListener: (name, listener) => {
      listeners[name] = listener
    },
    clients: { matchAll: async () => pages, openWindow: async (url) => opened.push(url) },
  }
  let live = false
  vm.runInNewContext(fs.readFileSync('web/sw.js', 'utf8'), {
    self,
    URL,
    Response,
    fetch: async () => {
      if (!live) throw Error()
      return new Response('live')
    },
  })
  const request = { method: 'GET', mode: 'navigate', url: 'https://test.invalid/' }
  function visit(changes = {}) {
    let result = null
    listeners.fetch({
      request: { ...request, ...changes },
      respondWith: (r) => {
        result = r
      },
    })
    return result
  }
  for (const url of ['/api/status', '/?expired=1', '/login', '/auth/callback', '/logout'])
    assert.equal(visit({ url: self.location.origin + url }), null)
  assert.equal(visit({ method: 'POST' }), null)
  assert.equal(visit({ mode: 'cors' }), null)
  const down = await visit()
  assert.equal(down.status, 503)
  assert.equal(down.headers.get('Cache-Control'), 'no-store')
  assert.match(await down.text(), /다시 연결/)
  live = true
  assert.equal(await (await visit()).text(), 'live')
  function click() {
    let pending
    listeners.notificationclick({ notification: { close() {} }, waitUntil: (p) => (pending = p) })
    return pending
  }
  await click()
  assert.deepEqual(opened, ['/#alerts'])
  let message = ''
  pages = [
    { url: self.location.origin + '/login' },
    {
      url: request.url,
      focus: async () => {},
      postMessage: (m) => {
        message = m.type
      },
    },
  ]
  await click()
  assert.equal(message, 'orbit-alerts')
  assert.equal(opened.length, 1)
}
async function checkPolling() {
  let calls = 0,
    timers = 0,
    completed = 0
  const noop = () => {}
  const context = {
    window: { clearTimeout: noop, setTimeout: () => ++timers },
    AbortSignal,
    fetch: async () => {
      calls++
      return { ok: true, json: async () => ({}) }
    },
    monitoring: true,
    sessionCheck: noop,
    paintDsm: noop,
    paintApp: noop,
    acceptHealth: noop,
    recordUsage: noop,
    update: noop,
    plot: noop,
    syncDocker: noop,
    $: () => ({ hidden: false }),
    document: {
      hidden: false,
      addEventListener: (name, fn) => {
        context[name] = fn
      },
    },
    connectionResult: () => completed++,
  }
  vm.runInNewContext(fs.readFileSync('web/scripts/poll.js', 'utf8'), context)
  await Promise.all([context.poll(), context.poll()])
  assert.equal(calls, 1)
  assert.equal(timers, 1)
  assert.equal(completed, 1)
  assert.equal(await context.poll(), true)
  assert.equal(calls, 2)
  assert.equal(timers, 2)
  const active = context.poll()
  context.document.hidden = true
  context.visibilitychange()
  await active
  assert.equal(timers, 2)
  context.document.hidden = false
  context.visibilitychange()
  await context.poll()
  assert.equal(calls, 4)
  assert.equal(timers, 3)
}
Promise.all([checkWorker(), checkPolling()]).then(() =>
  console.log('PASS navigation, alerts, reconnect and request coalescing'),
)
