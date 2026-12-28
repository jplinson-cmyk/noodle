import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PersonContext } from '../../server/core/context.ts'
import { cell, line, plain, readCsv } from '../../server/core/csv.ts'
import { sendTable, startDownload, zipOf } from '../../server/core/download.ts'
import { ask, fetchOutside, isPublic } from '../../server/core/fetch-outside.ts'
import { files } from '../../server/core/files.ts'
import { forget, hit, limit, waitFor } from '../../server/core/limits.ts'
import { safeError, safePath } from '../../server/core/log.ts'
import { sendMail } from '../../server/core/mail.ts'
import { settings } from '../../server/core/settings.ts'
import { renderMarkdown } from '../../shared/markdown.ts'
import { type Kit, makeKit } from '../kit/index.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

describe('an address that somebody typed', () => {
  it('never leads into the own network', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.31.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '255.255.255.255',
      '::1',
      '::ffff:10.0.0.1',
      'x',
    ])
      expect(isPublic(ip), ip).toBe(false)
    for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1']) expect(isPublic(ip), ip).toBe(true)

    const why = async (address: string) => (await fetchOutside(address, { field: 'feed' }).catch((error) => error)).cause?.fields.feed
    for (const address of ['http://127.0.0.1/', 'http://localhost/', 'https://2130706433/', 'http://0x7f.1/', 'http://[::1]/'])
      expect(await why(address), address).toBe('This address could not be reached.')
    for (const address of ['file:///etc/passwd', 'ftp://example.com', 'http://example.com:22/', 'https://me:secret@example.com/', 'nonsense', '']) {
      expect(await why(address), address).toBe('Use a web address that starts with https://')
    }
  })

  describe('is asked', () => {
    let close = () => {}
    afterEach(() => close())
    const serve = async (answer: RequestListener) => {
      const server = createServer(answer).listen(0, '127.0.0.1')
      close = () => void server.close()
      await new Promise((ready) => server.once('listening', ready))
      return new URL(`http://name.invalid:${(server.address() as AddressInfo).port}/feed?x=1`)
    }

    it('at the address that was checked, with the name in the request', async () => {
      const url = await serve(async (request, response) => response.end(`${request.method} ${request.url} ${request.headers.host} ${await buffer(request)}`))
      expect(await ask(url, '127.0.0.1', { method: 'POST', body: 'é' })).toEqual({ status: 200, text: `POST /feed?x=1 ${url.host} é` })
    })

    it('without following it elsewhere, and only up to the limit', async () => {
      const url = await serve((request, response) => {
        if (request.url?.includes('x=1')) response.writeHead(302, { location: 'http://127.0.0.1/' }).end('moved')
        else response.end('x'.repeat(5000))
      })
      expect(await ask(url, '127.0.0.1', {})).toEqual({ status: 302, text: 'moved' })
      url.search = ''
      expect(await ask(url, '127.0.0.1', { maxBytes: 4999 })).toEqual({ status: 200, text: null })
      expect((await ask(url, '127.0.0.1', { maxBytes: 5000 })).text).toHaveLength(5000)
    })
  })
})

describe('an email', () => {
  it('has the texts of the site and nothing that a name could add', async () => {
    await settings.change(t.ctx, { site_name: 'A & B', support_email: 'help@noodle.test' })
    await sendMail(
      t.ctx,
      { email: 'stella@noodle.test', name: 'Stella" <evil@noodle.test>' },
      {
        subject: 'Hello\r\nBcc: x@noodle.test',
        greeting: 'Hello <b>',
        lines: ['One\ntwo'],
        markdown: '[Course](/courses/3) ![](/files/1) <script>x</script>',
        button: { label: 'Open', url: '/courses/3?a=1&b=2' },
        footer: 'Why.',
      },
    )
    const [mail] = await t.mails()
    expect(mail).toMatchObject({ to: 'stella@noodle.test', subject: 'Hello Bcc: x@noodle.test', replyTo: { address: 'help@noodle.test' } })
    expect(mail?.text).toContain('Open: http://localhost:8090/courses/3?a=1&b=2')
    expect(mail?.html).toContain('Hello &#60;b&#62;')
    expect(mail?.html).toContain('href="http://localhost:8090/courses/3"')
    expect(mail?.html).toContain('src="http://localhost:8090/files/1"')
    expect(mail?.html).toContain('A &#38; B')
    expect(mail?.html).not.toContain('<script')
  })
})

describe('a table as a file', () => {
  const reply = () => {
    const seen: { headers: Record<string, string>; body?: unknown } = { headers: {} }
    const self = {
      type: (value: string) => self.header('Content-Type', value),
      header: (name: string, value: string) => {
        seen.headers[name] = value
        return self
      },
      send: (body: unknown) => {
        seen.body = body
        return self
      },
    }
    return { seen, reply: self as never }
  }

  it('is never a formula in a spreadsheet', () => {
    const { seen, reply: to } = reply()
    sendTable(
      to,
      'csv',
      'Grades: Term 1',
      ['Name', 'Grade'],
      [
        ['=HYPERLINK("x")', 5],
        ['Ann; =1+1', -2],
        ['-', '-'],
        ['Ünal, "Al"', null],
      ],
    )
    expect(seen.headers['Content-Disposition']).toBe("attachment; filename*=UTF-8''grades-term-1.csv")
    expect(seen.body).toBe('\ufeffName,Grade\n"\'=HYPERLINK(""x"")",5\n"Ann;\' =1+1",-2\n\'-,-\n"Ünal, ""Al""",\n')
    expect(readCsv(String(seen.body)).rows.map((row) => row.map((one) => plain(one)))).toEqual([
      ['Name', 'Grade'],
      ['=HYPERLINK("x")', '5'],
      ['Ann; =1+1', '-2'],
      ['-', '-'],
      ['Ünal, "Al"', ''],
    ])
    expect(cell("'=1")).toBe("''=1")
    expect(line(['a b', 'c'])).toBe('"a b",c')
    sendTable(to, 'csv', 'Grades', ['Name', 'Grade'], [['Ann; =1+1', 5]], '\t')
    expect(seen.headers).toMatchObject({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': "attachment; filename*=UTF-8''grades.txt" })
    expect(seen.body).toBe('\ufeffName\tGrade\n"Ann;\' =1+1"\t5\n')
  })

  it('opens in Excel', () => {
    const { seen, reply: to } = reply()
    sendTable(to, 'xlsx', 'Grades', ['Name', 'Grade'], [['=1+1 <&>\x01', 9.5]])
    const parts = unzipSync(seen.body as Buffer)
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml'] as Uint8Array)
    expect(sheet).toContain('<c t="inlineStr"><is><t xml:space="preserve">=1+1 &#60;&#38;&#62;</t></is></c><c><v>9.5</v></c>')
    expect(sheet).not.toContain('<f>')
    expect(Object.keys(parts)).toHaveLength(5)
    expect(() => sendTable(to, 'constructor', 'x', [], [])).toThrow()
  })

  it('is in the log, and there is a limit', async () => {
    const user = await t.make.user()
    const ctx = { ...t.ctx, user, session: {} } as unknown as PersonContext
    const course = await t.make.course()
    for (let i = 0; i < 30; i++) await startDownload(ctx, 'grades.downloaded', { courseId: course.id, data: { format: 'csv' } })
    await expect(startDownload(ctx, 'grades.downloaded')).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    expect(await t.db.selectFrom('audit_events').select('id').where('name', '=', 'grades.downloaded').execute()).toHaveLength(30)
  })
})

it('packs files into a ZIP with safe names', async () => {
  const user = await t.make.user()
  const big = Buffer.alloc(300_000, 'z')
  const file = await files.write(t.ctx, { to: ['user', user.id], collection: 'x', name: 'big.bin', content: big, by: user.id })
  const zip = await buffer(
    zipOf([
      { name: 'Essays/one.txt', content: 'first' },
      { name: 'essays/One.txt', content: 'second' },
      { name: '../../out:side.txt', content: 'third' },
      { name: 'big.bin', path: file.path },
    ]),
  )
  const parts = unzipSync(zip)
  expect(Object.keys(parts)).toEqual(['Essays/one.txt', 'essays/One (2).txt', '_/_/out_side.txt', 'big.bin'])
  expect(strFromU8(parts['essays/One (2).txt'] as Uint8Array)).toBe('second')
  expect(Buffer.from(parts['big.bin'] as Uint8Array).equals(big)).toBe(true)
  const gone = zipOf([{ name: 'gone', path: 'files/gone' }])
  await expect(buffer(gone)).rejects.toThrow('ENOENT')
})

it('reads CSV files of any program', () => {
  expect(readCsv('\ufeffname;email\r\n"Ann; B";a@noodle.test\r\n;\r\n"two\nlines";x')).toEqual({
    separator: ';',
    // As a spreadsheet counts them: the empty row 3 is left out.
    numbers: [1, 2, 4],
    rows: [
      ['name', 'email'],
      ['Ann; B', 'a@noodle.test'],
      ['two\nlines', 'x'],
    ],
  })
  expect(readCsv('a\tb\n1\t2').rows).toEqual([
    ['a', 'b'],
    ['1', '2'],
  ])
  expect(readCsv('5" pipe,x').rows).toEqual([['5" pipe', 'x']])
  expect(readCsv('').rows).toEqual([])
})

describe('Markdown', () => {
  it('shows what people wrote, without HTML and without links that run something', () => {
    const html = renderMarkdown(
      '**Hi** <b>you</b> <script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](/courses/1) [c](//evil.example) [d](mailto:a@noodle.test) [e](data:text/html,x)',
    )
    expect(html).toContain('<strong>Hi</strong>')
    expect(html).not.toMatch(/<b>|<script|alert\(1\)<|onerror|href="javascript|href="\/\/evil|href="data/)
    expect(html).toContain('<a href="/courses/1">b</a>')
    expect(html).toContain('href="mailto:a@noodle.test"')
  })

  it('has tables, tasks, crossed out text and links that were only typed', () => {
    expect(renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<td>1</td>')
    expect(renderMarkdown('- [x] done\n- [ ] open')).toMatch(/☑ done[\s\S]*☐ open/)
    expect(renderMarkdown('~~old~~')).toContain('<s>old</s>')
    expect(renderMarkdown('see https://noodle.test/a')).toContain('href="https://noodle.test/a"')
    expect(renderMarkdown('```\n<b>\n```')).toContain('&lt;b&gt;')
    expect(renderMarkdown(null)).toBe('')
    expect(renderMarkdown('>'.repeat(5000)).length).toBeLessThan(10_000)
  })
})

it('counts what somebody does', async () => {
  for (let i = 0; i < 3; i++) limit('trial|1', 3, 60)
  expect(() => limit('trial|1', 3, 60)).toThrow('Wait 60 seconds')
  expect(waitFor('trial|2', 3)).toBe(0)
  await t.at(new Date(Date.now() + 61_000))
  expect(() => limit('trial|1', 3, 60)).not.toThrow()
  hit('trial|3', 600)
  expect(() => limit('trial|3', 1, 600, 'Too many tries.')).toThrow('Too many tries. Wait 10 minutes')
  forget('trial|3')
  expect(waitFor('trial|3', 1)).toBe(0)
})

it('writes nothing secret into the log', async () => {
  const error = await t.db
    .insertInto('settings')
    .values([
      { key: 'somebody@noodle.test', value: '1' },
      { key: 'somebody@noodle.test', value: '1' },
    ])
    .execute()
    .catch((error) => error)
  expect(error.detail).toContain('somebody@noodle.test')
  expect(JSON.stringify(safeError(error))).not.toContain('somebody@noodle.test')
  expect(safePath('/reset-password/abcdef0123456789abcdef0123456789?email=x')).not.toMatch(/abcdef0123|email/)
})
