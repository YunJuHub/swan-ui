import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Script } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import * as i18n from '../src/site/i18n.ts'
import { UI, inspirationLabel, sitesLabel } from '../src/site/ui.ts'

const source = readFileSync(new URL('../src/site/chrome.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'chrome.tsx', { jsx: { runtime: 'classic' } })
const script = new Script(code.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  .replaceAll('import.meta.env', 'env') + '\nSiteFooter')

function render(locale, value) {
  const SiteFooter = script.runInNewContext({
    React, ...i18n, UI, inspirationLabel, sitesLabel, env: { VITE_SWAN_ICP: value },
    usePublication: () => ({ hidden: new Set() }), useHydrated: () => false, useLocation: () => undefined,
    Link: ({ children }) => children, Badge: ({ children }) => children, OperationsLink: () => null,
    PAGES: [], CATALOG: [], exactActive: {}, swan: '/swan.svg', SWAN_REPO: '/', sourceHref: () => '/',
    copyFor: () => ({}), words: () => ({}), communityName: {}, workspaceName: {},
  })
  return renderToStaticMarkup(React.createElement(SiteFooter, { locale, pathname: i18n.localizedPath('/', locale) }))
}

test('五语首页预渲染同一条居中备案链接，配置仅作为纯文字', () => {
  for (const locale of i18n.LOCALES) {
    const html = render(locale, '  测试ICP备<示例>&号  ')
    const links = html.match(/<a [^>]*href="https:\/\/beian\.miit\.gov\.cn\/"[^>]*>.*?<\/a>/g)
    assert.equal(links?.length, 1, locale)
    assert.match(links[0], /target="_blank" rel="noopener noreferrer"/)
    assert.match(links[0], />测试ICP备&lt;示例&gt;&amp;号<\/a>$/)
    assert.ok(html.includes('<p class="w-full text-center">' + links[0] + '</p>'))
  }
})

test('未设置、空值和纯空白不渲染链接或预留行', () => {
  const baseline = render('zh')
  assert.doesNotMatch(baseline, /beian\.miit\.gov\.cn/)
  assert.equal(render('zh', ''), baseline)
  assert.equal(render('zh', ' \t　'), baseline)
  const configured = render('zh', '测试备案号')
  assert.equal(configured.replace(/<p [^>]*><a [^>]*>测试备案号<\/a><\/p>/, ''), baseline)
})
