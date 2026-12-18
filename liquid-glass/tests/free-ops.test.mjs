import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { hasOpsPermission, resolveTodayPlan } from '../src/site/ops/operations-access.ts'

const source = readFileSync(new URL('../src/site/ops/platform.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'platform.tsx', { jsx: { runtime: 'classic' } })
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, '') + '\nPlatform')

function render(demo, access) {
  const Platform = script.runInNewContext({
    React, useEffect: React.useEffect, useState: React.useState, hasOpsPermission,
    location: { hash: '#manage/business' },
    Icon: () => null, SwanSelect: ({ children }) => children,
    Today: () => '待办面板', Business: () => '商业面板',
  })
  return renderToStaticMarkup(React.createElement(Platform, { demo, ...access }))
}

test('正式站旧链接不挂载商业面板，桌面菜单和移动选项都不显示入口', () => {
  for (const access of [{ owner: true }, { permissions: ['dashboard.read', 'finance.read'] }]) {
    const html = render(false, access)
    assert.doesNotMatch(html, /business|定价与结算|商业面板/)
    assert.match(html, /待办面板/)
  }
  assert.doesNotMatch(render(false, { permissions: ['finance.read'] }), /商业面板|待办面板/)
})

test('独立演示站仍按原权限打开商业面板', () => {
  assert.match(render(true, { permissions: ['finance.read'] }), /商业面板/)
  assert.doesNotMatch(render(true, { permissions: ['dashboard.read'] }), /business|定价与结算|商业面板/)
})

test('正式站首页快捷入口与待办统计排除演示结算队列', () => {
  const queue = [
    { key: 'refunds', href: '#manage/business', n: 2, late: 1 },
    { key: 'payouts', href: '#manage/business', n: 1, late: 1 },
    { key: 'cases', href: '#manage/cases', n: 1, late: 0 },
  ]
  const plan = resolveTodayPlan(queue, 4, 2, { owner: true }, false)
  assert.deepEqual(plan.items.map(row => row.key), ['cases'])
  assert.equal(plan.primaryAction.href, '#manage/cases')
  assert.equal(plan.total, 1)
  assert.equal(plan.late, 0)
  assert.equal(resolveTodayPlan(queue, 4, 2, { owner: true }, true).primaryAction.href, '#manage/business')
})
