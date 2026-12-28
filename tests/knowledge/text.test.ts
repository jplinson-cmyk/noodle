import { expect, it } from 'vitest'
import { compareLines, type GlossaryWord, inHtml, isTitle, linkPages, linksIn, linkWords, titleKey, wikiUrl } from '../../shared/knowledge-text.ts'
import { renderMarkdown } from '../../shared/markdown.ts'

const word = (entry: number, name: string, more: Partial<GlossaryWord> = {}): GlossaryWord => ({ entry, activity: 7, name: inHtml(name), exact: false, whole: true, ...more })
const words = [
  word(1, 'Black hole'),
  word(5, "Sun's path"),
  word(2, 'Reef', { exact: true }),
  word(3, 'fish', { whole: false }),
  word(1, 'R&D'),
  word(4, 'amp'),
  word(6, 'C++'),
  word(7, 'hole'),
]
const link = (entry: number, text: string) => `<a href="/activities/7/glossary/entries/${entry}" class="decoration-dotted">${text}</a>`
const linked = (text: string, except?: number) => linkWords(renderMarkdown(text), words, except).trim()

it('links each word of a glossary the first time only, the longest first', () => {
  expect(linked('One black hole, two black holes, a black hole.')).toBe(`<p>One ${link(1, 'black hole')}, two black holes, a black hole.</p>`)
  expect(linked('A black\nhole')).toBe(`<p>A ${link(1, 'black\nhole')}</p>`)
  expect(linked(`The Sun's path "moves"`)).toBe(`<p>The ${link(5, "Sun's path")} &quot;moves&quot;</p>`)
  expect(linked('Our R&D & you')).toBe(`<p>Our ${link(1, 'R&amp;D')} &amp; you</p>`)
  expect(linked('a reef, the Reef, a swordfish')).toBe(`<p>a reef, the ${link(2, 'Reef')}, a sword${link(3, 'fish')}</p>`)
  expect(linked('We write C++ and *BLACK HOLE*')).toBe(`<p>We write ${link(6, 'C++')} and <em>${link(1, 'BLACK HOLE')}</em></p>`)
  expect(linked('Éclair and ÉCLAIR').includes('glossary')).toBe(false)
  expect(linkWords('<p>un ÉCLAIR</p>', [word(8, 'éclair')])).toBe(`<p>un ${link(8, 'ÉCLAIR')}</p>`)
})

it('leaves code, headings, links, tags and parts of words alone', () => {
  for (const text of ['# Reef', '`Reef`', '    Reef', '[Reef](https://a.example)', '![Reef](/files/1 "Reef")', 'Reefs, coralReef', 'a &amp; b', ''])
    expect(linked(text)).not.toContain('glossary')
  expect(linked('Reef', 2)).toBe('<p>Reef</p>')
  expect(linked('<script>Reef</script> Reef')).not.toContain('<script')
  // The first one stands in a heading, so the second one is linked.
  expect(linked('# Reef\n\nReef')).toBe(`<h1>Reef</h1>\n<p>${link(2, 'Reef')}</p>`)
})

const pages = (text: string, unwritten: string[] = []) => linkPages(renderMarkdown(text), { activityId: 3, space: 'all' }, unwritten).trim()

it('turns the names of pages into links that are safe', () => {
  const html = pages('[[Tom & Jerry]] `[[Code]]` [[A|<script>alert(1)</script>]] [[<b>x</b>]] [web [[In]]](https://example.com)\n\n<script>bad()</script>')
  expect(html).toContain('<a href="/activities/3?space=all&amp;title=Tom+%26+Jerry">Tom &amp; Jerry</a>')
  expect(html).toContain('<code>[[Code]]</code>')
  expect(html).not.toContain('<script')
  expect(html).not.toContain('<b>')
  expect(pages('[[A]], then [[ ]] and [[a|]]')).toBe('<p><a href="/activities/3?space=all&amp;title=A">A</a>, then [[ ]] and [[a|]]</p>')
  expect(pages('[[Water  cycle|the "cycle"]]', ['water cycle'])).toBe(
    '<p><a href="/activities/3?space=all&amp;title=Water+cycle" class="text-danger! underline decoration-dashed" title="Not written yet">the &quot;cycle&quot;<span class="sr-only"> (not written yet)</span></a></p>',
  )
  expect(pages('[["><img src=x onerror=alert(1)>]]')).not.toMatch(/<img|onerror=/)
})

it('finds the pages that a text links to', () => {
  expect([...linksIn('[[Tom & Jerry]] `[[Code]]` ``[[a]] ` [[b]]`` [[A|b]] [[a]] [[2024]]')]).toEqual([
    ['tom & jerry', 'Tom & Jerry'],
    ['a', 'a'],
    ['2024', '2024'],
  ])
})

it('names a page the same whatever its capitals and spaces', () => {
  expect(titleKey(' water  CYCLE ')).toBe('water cycle')
  // A small letter can take more room than its capital. The column takes 240, and removing adds the id.
  expect([...titleKey('İ'.repeat(200))]).toHaveLength(220)
  expect(wikiUrl({ activityId: 3, space: 'g12', title: ' a  b ' }, 'history')).toBe('/activities/3?space=g12&title=a+b&tab=history')
  expect([isTitle(''), isTitle('a|b'), isTitle('a [b]'), isTitle('a'.repeat(200)), isTitle('a'.repeat(201))]).toEqual([false, false, false, true, false])
})

it('compares two texts line by line', () => {
  const short = (old: string, now: string) => compareLines(old, now).map(({ kind, line }) => [kind, line])
  expect(short('a\nb\nc\nd\ne', 'a\nc\nx\nd\nf')).toEqual([
    ['same', 'a'],
    ['removed', 'b'],
    ['same', 'c'],
    ['added', 'x'],
    ['same', 'd'],
    ['removed', 'e'],
    ['added', 'f'],
  ])
  expect(short('a', 'a')).toEqual([['same', 'a']])
  expect(short('a\r\nb', 'a\nb').every(([kind]) => kind === 'same')).toBe(true)
  const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i).join('\n')
  expect(compareLines(lines(1, 1500), lines(2001, 3500))).toHaveLength(3000)
})
