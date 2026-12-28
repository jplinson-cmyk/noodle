/**
 * What browser and server both work out about the text of glossaries and wikis. Without zod, because the pages of other
 * modules use the links to glossary words.
 */

export const squish = (text: string): string => text.trim().replace(/\s+/g, ' ')

/** Changes the text between the tags of finished HTML, never a tag, and nothing inside these elements. */
const betweenTags = (html: string, except: string, change: (text: string) => string): string =>
  html.replace(new RegExp(`<(${except})\\b.*?</\\1>|<[^>]*>|[^<]+`, 'gs'), (part) => (part.startsWith('<') ? part : change(part)))

/** As Markdown writes text into HTML. */
export const inHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const fromHtml = (text: string): string => text.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')

// ---- Words of a glossary

/** One word or keyword of an entry, as inHtml() gives it. exact: capital letters must match. whole: no letter or number may touch it. */
export type GlossaryWord = { entry: number; activity: number; name: string; exact: boolean; whole: boolean }

export const entryUrl = (activityId: number, entryId: number): string => `/activities/${activityId}/glossary/entries/${entryId}`

/** "a" to "z" of a sort key as a capital, or null for anything else ("Special"). */
export const letterOf = (sortKey: string): string | null => /^[a-z]/.exec(sortKey)?.[0].toUpperCase() ?? null

const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
/** Written out letter by letter, because some browsers cannot ignore case in one part of a pattern only. */
const anyCase = (text: string) =>
  [...text].map((sign) => (sign.toLowerCase() === sign.toUpperCase() ? literal(sign) : `(?:${literal(sign.toLowerCase())}|${literal(sign.toUpperCase())})`)).join('')

/**
 * Links glossary words where they appear in finished HTML: each entry the first time only, and never in code, a heading
 * or another link. The words come longest first, so "black hole" wins from "hole". except: the entry the text belongs to.
 */
export function linkWords(html: string, words: GlossaryWord[], except?: number): string {
  const flat = squish(html).toLowerCase()
  // Only words that are really there go into the pattern.
  const there = words.filter(({ entry, name }) => entry !== except && flat.includes(name.toLowerCase()))
  if (there.length === 0) return html

  const patterns = there.map(({ name, exact, whole }) => {
    const text = (exact ? literal(name) : anyCase(name)).replaceAll(' ', '\\s+')
    return whole ? `((?<![\\p{L}\\p{N}])${text}(?![\\p{L}\\p{N}]))` : `(${text})`
  })
  // A sign that is written as &amp; holds no word.
  const pattern = new RegExp(`&#?\\w+;|${patterns.join('|')}`, 'gu')
  const done = new Set<number>()
  return betweenTags(html, 'pre|code|a|h[1-6]', (text) =>
    text.replace(pattern, (found: string, ...groups: unknown[]) => {
      const word = there[groups.slice(0, there.length).findIndex((group) => group !== undefined)]
      if (!word || done.has(word.entry)) return found
      done.add(word.entry)
      return `<a href="${entryUrl(word.activity, word.entry)}" class="decoration-dotted">${found}</a>`
    }),
  )
}

// ---- Pages of a wiki

export const maxTitle = 200
/** Square brackets and the bar have a meaning inside a link to a page. */
export const isTitle = (title: string): boolean => title !== '' && [...title].length <= maxTitle && !/[[\]|]/.test(title)

/** How a title is compared: capitals and extra spaces do not make another page. Cut, because a small letter can take more room than its capital. */
export const titleKey = (title: string): string => [...squish(title).toLowerCase()].slice(0, 220).join('')

/** all: everyone. g12: one group. u34: one student. */
export type WikiPlace = { activityId: number; space: string; title: string }
export const wikiTabs = ['view', 'edit', 'comments', 'history', 'map', 'files', 'administration'] as const
export type WikiTab = (typeof wikiTabs)[number]

/** Pages are named, not numbered, so a link to a page still to be written is the same link afterwards. */
export const wikiUrl = ({ activityId, space, title }: WikiPlace, tab: WikiTab = 'view'): string =>
  `/activities/${activityId}?${new URLSearchParams({ space, title: squish(title), ...(tab !== 'view' && { tab }) })}`

/** The browser looks for these words, because the next save may then go over the newer text. */
export const newerText =
  'Someone saved this page while you were writing. Your text is still here. Open the page in another tab to see the newer text, copy over what you want to keep, then save again.'

/** [[Page name]] or [[Page name|words to show]] */
const pageLink = () => new RegExp(`\\[\\[([^\\[\\]|\\n]{1,${maxTitle}})(?:\\|([^\\[\\]\\n]{1,200}))?\\]\\]`, 'gu')

/** The pages a text links to: title key => title. */
export function linksIn(body: string): Map<string, string> {
  const links = new Map<string, string>()
  for (const [, name = ''] of body.replace(/(`+).*?\1/gs, '').matchAll(pageLink())) {
    const title = squish(name)
    if (title !== '') links.set(titleKey(title), title)
  }
  return links
}

/** Turns [[Page name]] in finished HTML into links within the same wiki. unwritten: the title keys of pages that do not exist yet. */
export const linkPages = (html: string, { activityId, space }: Omit<WikiPlace, 'title'>, unwritten: string[]): string =>
  betweenTags(html, 'pre|code|a', (text) =>
    text.replace(pageLink(), (found, name: string, label: string = name) => {
      const title = squish(fromHtml(name))
      if (title === '') return found
      const href = inHtml(wikiUrl({ activityId, space, title }))
      return unwritten.includes(titleKey(title))
        ? `<a href="${href}" class="text-danger! underline decoration-dashed" title="Not written yet">${label}<span class="sr-only"> (not written yet)</span></a>`
        : `<a href="${href}">${label}</a>`
    }),
  )

// ---- What changed between two texts, line by line

export type LineChange = { kind: 'same' | 'removed' | 'added'; line: string }

// shortcut: past this many comparisons the changed part is shown as all removed, then all added. Use a linear-space diff if long pages need better.
const mostComparisons = 250_000

export function compareLines(old: string, now: string): LineChange[] {
  const before = old.replaceAll('\r\n', '\n').split('\n')
  const after = now.replaceAll('\r\n', '\n').split('\n')
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end++

  const same = (line: string): LineChange => ({ kind: 'same', line })
  return [
    ...before.slice(0, start).map(same),
    ...compareMiddle(before.slice(start, before.length - end), after.slice(start, after.length - end)),
    ...before.slice(before.length - end).map(same),
  ]
}

/** The longest run of lines that both have stays. */
function compareMiddle(old: string[], now: string[]): LineChange[] {
  // length[i][j]: how many lines the rest of old from i and of now from j have in common.
  const length: Uint32Array[] = []
  const common = (i: number, j: number) => length[i]?.[j] ?? 0
  if (old.length * now.length <= mostComparisons) {
    for (let i = old.length - 1; i >= 0; i--) {
      const row = new Uint32Array(now.length)
      length[i] = row
      for (let j = now.length - 1; j >= 0; j--) row[j] = old[i] === now[j] ? common(i + 1, j + 1) + 1 : Math.max(common(i + 1, j), common(i, j + 1))
    }
  }

  const lines: LineChange[] = []
  let i = 0
  let j = 0
  while (i < old.length && j < now.length) {
    if (old[i] === now[j]) {
      lines.push({ kind: 'same', line: old[i++] as string })
      j++
    } else if (common(i + 1, j) >= common(i, j + 1)) lines.push({ kind: 'removed', line: old[i++] as string })
    else lines.push({ kind: 'added', line: now[j++] as string })
  }
  return [...lines, ...old.slice(i).map((line): LineChange => ({ kind: 'removed', line })), ...now.slice(j).map((line): LineChange => ({ kind: 'added', line }))]
}
