import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = (p) => fileURLToPath(new URL(p, import.meta.url))
const tick = () => new Promise((resolve) => setImmediate(resolve))

function makeReact() {
  let current = null
  let cursor = 0
  let dirty = false
  let pending = []
  const instances = new Map()
  const React = {
    createElement(type, props, ...children) {
      const flat = []
      for (const c of children) { if (Array.isArray(c)) flat.push(...c); else if (c !== null && c !== undefined && c !== false) flat.push(c) }
      return { type, props: Object.assign({}, props || {}, { children: flat }) }
    },
    useState(initial) {
      const inst = current
      const index = cursor++
      if (!inst.hooks[index]) inst.hooks[index] = { value: typeof initial === 'function' ? initial() : initial }
      const hook = inst.hooks[index]
      const set = (next) => {
        const value = typeof next === 'function' ? next(hook.value) : next
        if (!Object.is(value, hook.value)) { hook.value = value; dirty = true }
      }
      return [hook.value, set]
    },
    useEffect(fn, deps) {
      const inst = current
      const index = cursor++
      const prev = inst.hooks[index]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))
      if (changed) {
        inst.hooks[index] = { deps: deps ? deps.slice() : null, cleanup: prev ? prev.cleanup : null, fn }
        pending.push({ inst, index })
      }
    },
    useRef(initial) {
      const inst = current
      const index = cursor++
      if (!inst.hooks[index]) inst.hooks[index] = { current: initial }
      return inst.hooks[index]
    },
  }
  function renderTree(element) {
    if (element === null || element === undefined || element === false || element === true) return null
    if (typeof element === 'string' || typeof element === 'number') return { text: String(element) }
    if (typeof element.type === 'function') {
      let inst = instances.get(element.type)
      if (!inst) { inst = { hooks: [] }; instances.set(element.type, inst) }
      const saved = current
      const savedCursor = cursor
      current = inst
      cursor = 0
      const out = element.type(element.props || {})
      current = saved
      cursor = savedCursor
      const node = renderTree(out)
      return { component: element.type.name, children: node ? [node] : [] }
    }
    const children = []
    const raw = element.props && element.props.children
    const list = Array.isArray(raw) ? raw : (raw === undefined || raw === null ? [] : [raw])
    for (const c of list) { const n = renderTree(c); if (n) children.push(n) }
    return { type: element.type, className: element.props && element.props.className, props: element.props || {}, children }
  }
  function runEffects() {
    const jobs = pending
    pending = []
    for (const job of jobs) {
      const hook = job.inst.hooks[job.index]
      if (typeof hook.cleanup === 'function') hook.cleanup()
      const cleanup = hook.fn()
      hook.cleanup = typeof cleanup === 'function' ? cleanup : null
    }
  }
  function render(element) {
    let tree = null
    for (let i = 0; i < 30; i++) {
      dirty = false
      tree = renderTree(element)
      runEffects()
      if (!dirty) break
    }
    return tree
  }
  function unmount() {
    for (const inst of instances.values()) {
      for (const hook of inst.hooks) {
        if (hook && typeof hook.cleanup === 'function') { hook.cleanup(); hook.cleanup = null }
      }
    }
    instances.clear()
  }
  return { React, render, unmount }
}

function textOf(node) {
  if (!node) return ''
  if (node.text !== undefined) return node.text
  return (node.children || []).map(textOf).join(' ')
}
function findByClass(node, cls, out = []) {
  if (!node) return out
  if (node.className && String(node.className).split(' ').includes(cls)) out.push(node)
  for (const c of node.children || []) findByClass(c, cls, out)
  return out
}

async function loadClient(React) {
  const code = await readFile(here('../lib/client.js'), 'utf8')
  let spec = null
  const fetchCalls = []
  const sandbox = {
    window: { __ModuleLoader__: { load(s) { spec = s } } },
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, URL, JSON, Object, Promise, Date, Array, String, Number, Math, Error, RegExp, Buffer,
    fetch(url, init) {
      fetchCalls.push(String(url))
      const body = init && init.body ? JSON.parse(init.body) : null
      if (sandbox.fetchResponder) return Promise.resolve(sandbox.fetchResponder(String(url), body))
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('{}') })
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox, { filename: 'lib/client.js' })
  assert.ok(spec && spec.id === 'dsh-model-line', 'bundle registers under package id')
  const exported = spec.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected require: ' + name)
  })
  return { exported, fetchCalls, sandbox }
}

function createCtx(services, dockEntries = []) {
  const state = { render: null, spec: null }
  const dockListeners = new Set()
  let entries = dockEntries
  const slots = {
    register(spec, render) {
      state.spec = spec
      state.render = render
      return () => {}
    },
    inject(name, cb) { cb() },
    entries(name) { return name === 'conversation.composer.dock' ? entries : [] },
    subscribe(name, cb) { dockListeners.add(cb); return () => dockListeners.delete(cb) },
    _setEntries(next) { entries = next; for (const cb of dockListeners) cb() },
  }
  const ctx = {
    slots,
    locale: { language: 'zh-CN', register() { return () => {} } },
    get(key) {
      if (key === 'slots') return slots
      return Object.hasOwn(services, key) ? services[key] : null
    },
    effect(fn) { const cleanup = fn(); return cleanup },
  }
  return { ctx, state, slots }
}

function makeDirectories({ snapshot }) {
  let current = snapshot
  const listeners = new Set()
  const store = {
    getSnapshot: () => current,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  return {
    directoryFor() {
      return {
        store,
        load: async () => current,
      }
    },
    set(next) { current = next; for (const fn of listeners) fn() },
  }
}

const WORKBUDDY_SNAPSHOT = {
  current: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' },
  groups: [{
    id: 'workbuddy',
    name: 'WorkBuddy',
    models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] }],
  }],
}

async function caseWithDirectory() {
  const react = makeReact()
  const { exported, fetchCalls } = await loadClient(react.React)
  const dirs = makeDirectories({ snapshot: WORKBUDDY_SNAPSHOT })
  const { ctx, state } = createCtx({ modelDirectories: dirs })
  await exported.apply(ctx)
  assert.equal(state.spec.name, 'conversation.composer.dock')
  assert.equal(state.spec.id, 'stats')
  assert.equal(state.spec.priority, -1000)
  const element = state.render({ sessionId: 's1' })
  const tree = react.render(element)
  const text = textOf(tree)
  assert.ok(text.includes('WorkBuddy'), 'provider label rendered: ' + text)
  assert.ok(text.includes('DeepSeek-V4.1-Flash'), 'model label rendered: ' + text)
  assert.ok(text.includes('视觉'), 'vision pill rendered: ' + text)
  assert.equal(findByClass(tree, 'bi-vision').length, 1, 'single vision pill')
  assert.ok(!text.includes('刷新失败'), 'no refresh-failed badge')
  assert.ok(!text.includes('0.11'), 'no numeric spend/multiplier')
  assert.equal(fetchCalls.length, 0, 'no RPC on display path when directory already provides capability')

  // 模型切换：store 发布后立即跟随
  dirs.set({
    current: { provider: 'deepseek', model: 'deepseek-v4' },
    groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-v4', name: 'DeepSeek V4', inputModalities: ['text'] }] }],
  })
  const switched = textOf(react.render(element))
  assert.ok(switched.includes('V4'), 'model switch reflected (provider prefix stripped): ' + switched)
  assert.ok(!switched.includes('视觉'), 'vision pill disappears for text-only model')
  react.unmount()
}

async function caseWithoutModelDirectories() {
  const react = makeReact()
  const { exported, fetchCalls } = await loadClient(react.React)
  const { ctx, state } = createCtx({})
  await exported.apply(ctx)
  const element = state.render({ sessionId: 's1' })
  const tree = react.render(element)
  const text = textOf(tree)
  assert.ok(text.includes('未知') && text.includes('未知模型'), 'unknown placeholder: ' + text)
  assert.equal(findByClass(tree, 'bi-vision').length, 0)
  assert.equal(fetchCalls.length, 0, 'no fetch when modelDirectories is missing')
  react.unmount()
}

async function caseCapabilityFallback() {
  const react = makeReact()
  const { exported, fetchCalls, sandbox } = await loadClient(react.React)
  const snapshot = {
    current: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' },
    groups: [{ id: 'workbuddy', name: 'WorkBuddy', models: [{ id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash' }] }],
  }
  const dirs = makeDirectories({ snapshot })
  sandbox.fetchResponder = (url) => ({
    ok: true, status: 200,
    text: () => Promise.resolve(JSON.stringify({ provider: 'workbuddy', model: 'deepseek-v4.1-flash', acceptsImageInput: true, reason: 'resolved' })),
  })
  const { ctx, state } = createCtx({ modelDirectories: dirs })
  await exported.apply(ctx)
  const element = state.render({ sessionId: 's1' })
  const before = react.render(element)
  assert.equal(findByClass(before, 'bi-vision').length, 0, 'no pill while capability unknown')
  assert.equal(findByClass(before, 'bi-model-capability-pending').length, 1, 'pending placeholder shown')
  await tick()
  await tick()
  const after = react.render(element)
  const text = textOf(after)
  assert.ok(text.includes('视觉'), 'vision pill from host fallback: ' + text)
  assert.ok(fetchCalls.length >= 1 && fetchCalls.every((u) => u.includes('/getModelInfo')), 'only getModelInfo is called: ' + fetchCalls.join(','))
  react.unmount()
}

async function caseHostRoutes() {
  const host = await import('../lib/index.js')
  let handler = null
  let llm = { resolveModelInfo: async (provider, model) => ({ id: model, inputModalities: ['text', 'image'] }) }
  const webCtx = {
    effect(fn) { fn() },
    webServer: { register(spec) { handler = spec.handler; return () => {} } },
  }
  host.default.apply({
    get(key) { return key === 'llm' ? llm : null },
    inject(names, cb) { cb(webCtx) },
  })
  assert.ok(handler, 'host registers web route')

  async function call(method, url, body) {
    const handlers = {}
    const req = {
      method,
      url,
      destroy() {},
      on(event, cb) {
        handlers[event] = cb
        if (event === 'end') {
          if (body !== undefined) handlers.data(Buffer.from(body))
          cb()
        }
      },
    }
    const res = { status: 0, body: '', headersSent: false, writeHead(s) { this.status = s; this.headersSent = true }, end(b) { this.body = b }, destroy() {} }
    await handler(req, res)
    let parsed = null
    try { parsed = JSON.parse(res.body) } catch (err) { parsed = null }
    return { status: res.status, body: parsed }
  }

  const ok = await call('POST', '/_dsh/dsh-model-line/getModelInfo', JSON.stringify({ selection: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' } }))
  assert.equal(ok.status, 200)
  assert.equal(ok.body.acceptsImageInput, true)

  for (const removed of ['getPricing', 'getUsageSummary', 'getBillingMode', 'getSubscriptionSnapshot', 'getBillingStatus', 'getBalanceSnapshot', 'getConfig', 'getUpdateInfo', 'setInfoDensity']) {
    const r = await call('POST', '/_dsh/dsh-model-line/' + removed, '{}')
    assert.equal(r.status, 404, removed + ' should be gone')
    assert.ok(String(r.body.error).includes('unknown method'), removed + ' reports unknown method')
  }

  const bad = await call('POST', '/_dsh/dsh-model-line/getModelInfo', '{bad')
  assert.equal(bad.status, 400)
  const other = await call('POST', '/_dsh/other/x', '{}')
  assert.equal(other.status, 404)

  llm = null
  const noLlm = await call('POST', '/_dsh/dsh-model-line/getModelInfo', JSON.stringify({ selection: { provider: 'workbuddy', model: 'uncached-model' } }))
  assert.equal(noLlm.status, 200)
  assert.equal(noLlm.body.acceptsImageInput, null)
}

async function caseNativeRowLayout() {
  const react = makeReact()
  const { exported } = await loadClient(react.React)
  const dirs = makeDirectories({ snapshot: WORKBUDDY_SNAPSHOT })
  const { ctx, state, slots } = createCtx({ modelDirectories: dirs }, [{ options: { id: 'activity' } }, { options: { id: 'usage' } }])
  await exported.apply(ctx)
  const element = state.render({ sessionId: 's1' })
  const withPills = react.render(element)
  const rootOn = findByClass(withPills, 'bi-root')[0]
  assert.ok(rootOn, 'bar root rendered')
  assert.equal(rootOn.props['data-native-pills'], 'true', 'native pills mark the root for the second-line CSS')
  const text = textOf(withPills)
  assert.ok(text.includes('WorkBuddy') && text.includes('DeepSeek-V4.1-Flash') && text.includes('视觉'), 'content unchanged: ' + text)
  slots._setEntries([])
  const withoutPills = react.render(element)
  assert.equal(findByClass(withoutPills, 'bi-root')[0].props['data-native-pills'], 'false', 'no native pills -> inline row')
  react.unmount()
}

const staticChecks = async () => {
  const hostSrc = await readFile(here('../src/host.js'), 'utf8')
  const clientSrc = await readFile(here('../lib/client.js'), 'utf8')
  for (const banned of ['subscriptionEngine', 'billingEngine', 'createLedgerClient', 'getUsageSummary', 'getPricing', 'getSubscriptionSnapshot', 'getBillingStatus', 'getBillingMode', 'getBalanceSnapshot', 'selfUpdater', 'whatsNew', 'setInfoDensity', 'plugins.bundle.config']) {
    assert.ok(!hostSrc.includes(banned), 'host must not contain ' + banned)
    assert.ok(!clientSrc.includes(banned), 'client bundle must not contain ' + banned)
  }
  assert.ok(!clientSrc.includes('刷新失败'), 'client has no refresh-failed copy')
  assert.ok(!hostSrc.includes('./ledger-') && !hostSrc.includes('./session-accounts'), 'host imports no removed modules')
  // 单独成行：dock 换成 wrap flex，slot 包裹层 display:contents，模型行 order 1 + 满宽，原生统计 order 0。
  assert.ok(clientSrc.includes('[data-composer-dock]:has(.bi-root[data-native-pills="true"]) { display: flex; flex-wrap: wrap;'), 'dock wraps into rows')
  assert.ok(clientSrc.includes('> [data-slot="conversation.composer.dock"] { display: contents; }'), 'slot wrapper unwrapped')
  assert.ok(clientSrc.includes('.bi-root[data-native-pills="true"] { flex: 0 0 100%; width: 100%; min-width: 0; order: 1; }'), 'model row takes its own line')
  assert.ok(clientSrc.includes('[data-composer-stat] { order: 0;'), 'native stats stay on the first row')
  // 文档与代码不得出现历史命名或来源字样（按片段拼装，避免测试文件自身带出这些词）。
  const readme = await readFile(here('../README.md'), 'utf8')
  const pkg = await readFile(here('../package.json'), 'utf8')
  const bannedWords = ['bottom' + '-info-bar', '裁' + '剪', '剪' + '裁', '精' + '简', 'v1.' + '44', 'song' + 'oao25', '原' + '插件', '原' + '仓库', '从 ' + 'dsh']
  for (const word of bannedWords) {
    assert.ok(!readme.includes(word), 'README must not mention ' + word)
    assert.ok(!pkg.includes(word), 'package.json must not mention ' + word)
    assert.ok(!hostSrc.includes(word), 'host must not mention ' + word)
    assert.ok(!clientSrc.includes(word), 'client must not mention ' + word)
  }
}

await caseWithDirectory()
console.log('ok 1/6 model row renders from modelDirectories and follows switches')
await caseWithoutModelDirectories()
console.log('ok 2/6 missing modelDirectories keeps empty state without throwing')
await caseCapabilityFallback()
console.log('ok 3/6 capability fallback via getModelInfo (llm.resolveModelInfo) restores vision pill')
await caseHostRoutes()
console.log('ok 4/6 host exposes only getModelInfo; removed RPCs are 404')
await caseNativeRowLayout()
console.log('ok 5/6 model row is marked to sit on its own line below native dock pills')
await staticChecks()
console.log('ok 6/6 static checks: layout CSS present, no legacy wording, no accounting code')
console.log('ALL PASS')
