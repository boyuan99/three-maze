// The list of all states, each with the ways to look at it (states.html).
import { createApp, h } from 'vue'
import '../../src/ui/base.css'
import { STATES } from './states.ts'

const groups = new Map<string, Array<[name: string, words: string]>>()
for (const [name, { group, words }] of Object.entries(STATES)) groups.set(group, [...groups.get(group) ?? [], [name, words]])
const link = (name: string, words: string, more = '') => h('a', { class: 'link', href: `page.html#state=${name}${more}`, style: 'margin-right: 14px' }, words)

document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
createApp(() => h('main', { class: 'notebook', style: 'min-height: 100vh; padding: 32px 40px' }, [
  h('p', { style: 'max-width: 76ch; margin-bottom: 16px' }, ['Each state goes on living from its moment. With \u201cstill\u201d its time stands, as in the pictures. ', link('', 'Without a state'), 'the window begins at rest and keeps what one chooses.']),
  ...[...groups].map(([group, states]) => h('section', { key: group, style: 'border-top: 1px solid var(--rule-firm); padding: 8px 0' }, [
    h('h2', { style: 'font-weight: var(--semibold); color: var(--ink)' }, group),
    ...states.map(([name, words]) => h('p', { key: name }, [link(name, name), words, ' ', link(name, 'dark', '&theme=dark'), link(name, 'still', '&still')])),
  ])),
])).mount('#list')
