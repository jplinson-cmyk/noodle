import { createElement, Fragment, type ReactNode, useMemo } from 'react'
import { renderMarkdown } from '../../../shared/markdown.ts'

/** Markdown with something in the place of every [[1]]. Made into elements, not put in as HTML, so that a field in it keeps what is typed. */
export function GappedText({ text, gap }: { text: string; gap: (id: string) => ReactNode }) {
  const body = useMemo(() => new DOMParser().parseFromString(renderMarkdown(text), 'text/html').body, [text])
  return <div className="reading leading-10!">{inside(body, gap)}</div>
}

const inside = (parent: Node, gap: (id: string) => ReactNode): ReactNode[] =>
  [...parent.childNodes].map((node, place) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: a text keeps its order
    if (node instanceof Text)
      return <Fragment key={place}>{node.data.split(/\[\[(\d+)\]\]/).map((part, i) => (i % 2 ? <Fragment key={part}>{gap(part)}</Fragment> : part))}</Fragment>
    if (!(node instanceof Element)) return null
    // The site takes no style of a text, and React no such text.
    const { class: className, style: _, ...rest } = Object.fromEntries([...node.attributes].map(({ name, value }) => [name, value]))
    return createElement(node.localName, { ...rest, className, key: place }, ...inside(node, gap))
  })
