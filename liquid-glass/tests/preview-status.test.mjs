import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { LOCALES } from '../src/site/i18n.ts'
import { UI } from '../src/site/ui.ts'

const source = readFileSync(new URL('../src/site/collection/snapshot-preview.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'snapshot-preview.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
const compiled = code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nSnapshotPreview'

// Record the actual JSX props while driving the detail frame's timer and message callbacks.
function detail(locale) {
  const state = []
  let cursor, nodes, effects, timeout, receive, frame
  const Preview = runInNewContext(compiled, {
    UI, labels: () => ({ retry: 'retry' }), useViewport() {},
    GlassButtonGroup: 'toolbar', GlassButtonGroupItem: 'button',
    GlassButtonGroupSeparator: 'separator', fragment: 'fragment',
    useRef: current => ({ current }),
    useEffect: setup => effects.push(setup),
    useState(value) {
      const index = cursor++
      if (!(index in state)) state[index] = value
      return [state[index], next => {
        state[index] = typeof next === 'function' ? next(state[index]) : next
      }]
    },
    window: {
      setTimeout(fn, ms) { assert.equal(ms, 15000); timeout = fn },
      clearTimeout() { timeout = undefined },
      addEventListener(type, fn) { if (type === 'message') receive = fn },
    },
    element(type, props, ...children) {
      if (type === 'iframe') props.ref.current = { contentWindow: frame }
      const node = { type, ...props, children }
      nodes.push(node)
      return node
    },
  })
  function render() {
    cursor = 0
    nodes = []
    effects = []
    frame = {}
    Preview({ item: { id: 'fixture', count: 1 }, locale, openCode() {} })
    for (const setup of effects) setup()
  }
  render()
  return {
    find: role => nodes.find(node => (node.role ?? node.type) === role),
    expire() { timeout(); render() },
    message(data) { receive({ source: frame, origin: 'null', data }); render() },
    retry() { nodes.find(node => node.type === 'button' && node.children[0] === 'retry').onClick(); render() },
  }
}

test('详情失败操作工具栏与预览缩放工具栏名称不同，重试和恢复后不残留', () => {
  const names = {
    zh: '预览操作', en: 'Preview actions', ja: 'プレビュー操作', ko: '미리보기 작업', tr: 'Önizleme işlemleri',
  }
  for (const locale of LOCALES) {
    const view = detail(locale)
    view.message({ type: 'swan:unavailable', reason: 'runtime' })
    for (const failure of ['runtime', 'timeout']) {
      if (failure === 'timeout') view.expire()
      const label = view.find('toolbar')['aria-label']
      assert.equal(label, names[locale])
      assert.notEqual(label, UI[locale].code.preview)
      assert.ok(view.find('alert').children[0])
      assert.equal(view.find('status').children[0], '')
      view.retry()
      assert.equal(view.find('toolbar'), undefined)
      assert.equal(view.find('alert'), undefined)
      assert.ok(view.find('status').children[0])
    }
    view.message('swan:ready')
    assert.equal(view.find('toolbar'), undefined)
    assert.equal(view.find('alert'), undefined)
    assert.equal(view.find('iframe')['data-playing'], true)
    assert.ok(view.find('status').children[0])
  }
})
