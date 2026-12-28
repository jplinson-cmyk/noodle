import { type ComponentProps, useMemo } from 'react'
import { useNavigate } from 'react-router'
import { fromServer } from '../../shared/from-server.ts'
import { renderMarkdown } from '../../shared/markdown.ts'
import { cx } from './cx.ts'

/** Text somebody wrote. change works on the finished HTML, such as for links to a glossary; what it puts in must be safe. */
export function Markdown({ text, change, className, ...rest }: { text: string | null | undefined; change?: (html: string) => string } & Omit<ComponentProps<'div'>, 'children'>) {
  const navigate = useNavigate()
  // One object for the same text, or React would write the HTML again each time the page around it is drawn.
  const html = useMemo(() => {
    const plain = renderMarkdown(text)
    return { __html: change ? change(plain) : plain }
  }, [text, change])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click too
    // biome-ignore lint/a11y/noStaticElementInteractions: the links inside are what is pressed
    <div
      className={cx('reading', className)}
      // The only place where it is allowed; renderMarkdown leaves no HTML of people in
      dangerouslySetInnerHTML={html}
      onClick={(event) => {
        // A link to a page of this program opens without loading everything again.
        const link = (event.target as Element).closest('a')
        const path = link?.getAttribute('href')
        if (!path?.startsWith('/') || fromServer.test(path) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(path)
      }}
      {...rest}
    />
  )
}
