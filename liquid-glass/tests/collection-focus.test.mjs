import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import { words } from '../src/site/space/words.ts'

// Exercise the card, checkbox and dialog callbacks across commits. A disabled
// button or an unmounted dialog leaves focus on the body in Chromium.
const source = readFileSync(new URL('../src/site/space/library.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'library.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'fragment' },
})
function fixture() {
  const document = { body: {} }
  const button = () => ({ focus() { document.activeElement = this } })
  const trigger = button(), tab = button(), done = button()
  const request = Promise.withResolvers()
  const desk = {
    folders: [{ id: 'a', name: 'A', items: ['card'] }], saved: ['card'], records: [{ id: 'card' }], recentAt: {},
  }
  let cursor, box = button(), key, inView = true
  const row = { querySelector: selector => selector === '[role=checkbox]' ? box : null }
  const list = { querySelector: selector => selector === '.ws-file-row:focus-within' && document.activeElement === box ? row : null }
  const section = {
    contains: node => node === row || (inView && node === trigger),
    querySelector: selector => selector === '.ws-folder-tabs [role=radio][aria-checked=true]' ? tab : null,
  }
  const slots = [], nodes = []
  const components = Object.fromEntries([...code.matchAll(/element\(([A-Z]\w*)\b/g)].map(([, name]) => [name, name]))
  const Library = runInNewContext(code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nLibrary', {
    ...components, document, words, fragment: 'fragment', titleFor: item => item.id,
    memo: fn => fn, useMemo: fn => fn(), useCallback: fn => fn,
    useRef: initial => slots[cursor++] ??= { current: initial },
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    element(type, props, child) {
      if (typeof type === 'function') return type(props)
      nodes.push({ type, ...props, child })
    },
  })
  const find = type => nodes.find(node => node.type === type)
  function render(pending = false) {
    cursor = nodes.length = 0
    Library({ desk, locale: 'zh', recent: false, pending, patch: () => request.promise })
    const listRef = nodes.find(node => node.className === 'ws-file-list')?.ref
    if (listRef) listRef.current = list
    const checkbox = find('Checkbox')
    if (checkbox && checkbox.key !== key) { key = checkbox.key; box = button() }
    find('section').ref(section)
  }
  render()
  trigger.focus()
  nodes.find(node => node['aria-label'] === '加入收藏夹').onClick({ currentTarget: trigger })
  render()
  box.focus()
  return {
    document, trigger, done, tab, get box() { return box },
    change() {
      find('Checkbox').onChange(false)
      document.activeElement = document.body
      render(true)
      assert.equal(document.activeElement, document.body)
    },
    async finish(ok) {
      request.resolve(ok)
      await new Promise(resolve => setImmediate(resolve))
      render()
    },
    close(method, visible = true, pending = false) {
      inView = visible
      if (method === 'done') nodes.find(node => node.child === '完成').onClick()
      else find('Dialog').onClose()
      document.activeElement = document.body
      render(pending)
    },
  }
}

test('归档写入后回到原行，失败重建复选框时聚焦新按钮', async () => {
  for (const ok of [true, false]) {
    const view = fixture(), original = view.box
    view.change()
    await view.finish(ok)
    assert.equal(view.box === original, ok)
    assert.equal(view.document.activeElement, view.box)
  }
})

test('请求期间已移动焦点或已关闭弹层，迟到的写入不夺回焦点', async () => {
  for (const closed of [false, true]) {
    const view = fixture()
    view.change()
    if (closed) view.close('cancel', true, true)
    else view.done.focus()
    await view.finish(false)
    assert.equal(view.document.activeElement, closed ? view.trigger : view.done)
  }
})

test('完成和关闭共用回焦逻辑，卡片移出当前筛选时回到选中收藏夹', () => {
  for (const method of ['done', 'cancel']) {
    for (const visible of [true, false]) {
      const view = fixture()
      view.close(method, visible)
      assert.equal(view.document.activeElement, visible ? view.trigger : view.tab)
    }
  }
})
