// What it is meant to do is in tests/core/outside.test.ts.
import { expect, test } from 'vitest'
import { renderMarkdown } from '../../shared/markdown.ts'

test('nothing people write runs or leaves the site unseen', () => {
  const bad = [
    '<script>alert(1)</script>after',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](java&#10;script:alert(1))',
    '[x](&#1;javascript:alert(1))',
    '[x](data:text/html,x)',
    '[x](//evil.test)',
    '[x](/\\evil.test)',
    '![x](vbscript:x)',
    '[x]: javascript:alert(1)\n\n[x]',
    '<svg><style>*{color:red}</style></svg>',
  ]
  for (const text of bad) {
    const html = renderMarkdown(text)
    expect(html.replace(/<\/?(p|a|img)\b[^>]*>/g, ''), text).not.toMatch(/<|alert\(1\)$|color:red/)
    expect(html, text).not.toMatch(/(href|src)="(\s*[a-z][a-z0-9+.-]*:(?<!https?:|mailto:)|[/\\]{2})|\son\w+=/i)
  }
})
