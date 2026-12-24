import MarkdownIt, { type Token } from 'markdown-it'

/** Text people write. HTML in it is left out, and links lead only to the web, to a mail address or to a page of this site. */
const markdown = new MarkdownIt({ html: true, linkify: true, maxNesting: 50 })

// Raw HTML is recognised so that it can be thrown away. With html: false its tags would stand in the text.
markdown.renderer.rules.html_block = () => ''
markdown.renderer.rules.html_inline = () => ''

markdown.linkify.set({ fuzzyEmail: false })
markdown.validateLink = (url) => {
  const address = url.trim()
  return /^(https?:|mailto:)/i.test(address) || !/^([a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(address)
}

markdown.core.ruler.push('noodle', (state) => {
  state.tokens.forEach((token, i) => {
    if (token.type !== 'inline') return
    token.children = withoutScripts(token.children ?? [])
    // "- [x] done" of a task list.
    const first = token.children[0]
    if (state.tokens[i - 2]?.type === 'list_item_open' && first?.type === 'text') first.content = first.content.replace(/^\[( |x|X)\] /, (_, mark) => (mark === ' ' ? '☐ ' : '☑ '))
  })
})

/** Only the tags would go, and what is between them would show as text. */
function withoutScripts(tokens: Token[]): Token[] {
  let inside: string | null = null
  return tokens.filter((token) => {
    if (token.type !== 'html_inline') return inside === null
    if (inside === null) inside = /^<(script|style)\b/i.exec(token.content)?.[1]?.toLowerCase() ?? null
    else if (token.content.toLowerCase().startsWith(`</${inside}`)) inside = null
    return true
  })
}

/** Safe to print as HTML. In the browser use <Markdown>, on the server it is for emails and files. */
export const renderMarkdown = (text: string | null | undefined): string => markdown.render(text ?? '')
