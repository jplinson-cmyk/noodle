import { existsSync, readdirSync, readFileSync, utimesSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it } from 'vitest'
import { config } from '../../server/config.ts'
import { bodyImages } from '../../server/core/body-images.ts'
import { inTransaction, type PersonContext } from '../../server/core/context.ts'
import { typeOf } from '../../server/core/file-type.ts'
import { cleanName, clearUploads, files, onDisk, opened, receive } from '../../server/core/files.ts'
import { settings } from '../../server/core/settings.ts'
import { siteImages } from '../../server/core/site-images.ts'
import { pictures } from '../../shared/files.ts'
import { type Kit, makeKit } from '../kit/index.ts'

let t: Kit
let ctx: PersonContext
beforeEach(async () => {
  t = await makeKit()
  ctx = { ...t.ctx, user: await t.make.user(), session: {} } as unknown as PersonContext
})

const png = Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1')
const send = async (name: string, content: string | Buffer, by = ctx) => (await receive(by, name, Readable.from([content]))).upload
const inFolder = (name: string) => (existsSync(path.join(config.storage, name)) ? readdirSync(path.join(config.storage, name)) : [])
const wrong = (field: string, message: string) => ({ cause: { fields: { [field]: expect.stringContaining(message) } } })
const to = ['activity', 5] as ['activity', number]

describe('an upload', () => {
  it('becomes a file once the form is saved', async () => {
    const upload = await send('Essay.docx', 'PK\x03\x04...')
    expect(inFolder('uploads')).toHaveLength(1)
    const file = await inTransaction(ctx, (ctx) => files.store(ctx as PersonContext, { to, collection: 'files', folder: 'Week 1', upload }))
    expect(file).toMatchObject({
      attachable_type: 'activity',
      attachable_id: 5,
      collection: 'files',
      folder: 'Week 1',
      name: 'Essay.docx',
      size: 7,
      uploaded_by: ctx.user.id,
      disk: 'local',
    })
    expect(file.mime).toContain('wordprocessingml')
    expect(file.path).toMatch(/^files\/[0-9a-f]{40}$/)
    expect(readFileSync(onDisk(file.path), 'latin1')).toBe('PK\x03\x04...')
    expect(inFolder('uploads')).toEqual([])
    await expect(files.store(ctx, { to, collection: 'files', upload })).rejects.toMatchObject(wrong('uploads', 'no longer here'))
    expect(files.view(file)).toEqual({ id: file.id, name: 'Essay.docx', url: `/files/${file.id}`, kind: 'other', icon: 'document-text', type: 'DOCX', size: '1 KB' })
  })

  it('stays when the form is taken back, and leaves no file', async () => {
    const upload = await send('a.txt', 'hello')
    await inTransaction(ctx, async (ctx) => {
      await files.store(ctx as PersonContext, { to, collection: 'files', upload })
      throw new Error('another field is wrong')
    }).catch(() => {})
    expect([inFolder('files'), inFolder('uploads').length, (await files.of(ctx, 'activity', 5)).length]).toEqual([[], 1, 0])
    await expect(files.store(ctx, { to, collection: 'files', upload })).resolves.toMatchObject({ name: 'a.txt' })
  })

  it('belongs to one person, for a day', async () => {
    const upload = await send('a.txt', 'hello')
    const other = { ...ctx, user: await t.make.user() } as PersonContext
    await expect(opened(other, upload)).rejects.toMatchObject(wrong('uploads', 'no longer here'))
    await expect(opened(ctx, 'made up', { field: 'file' })).rejects.toMatchObject(wrong('file', 'no longer here'))
    const [name = ''] = inFolder('uploads')
    await clearUploads()
    expect(inFolder('uploads')).toHaveLength(1)
    const old = new Date(Date.now() - 25 * 3600 * 1000)
    utimesSync(path.join(config.storage, 'uploads', name), old, old)
    await clearUploads()
    expect(inFolder('uploads')).toEqual([])
  })

  it('is refused when it is too large or of another kind', async () => {
    await settings.change(ctx, { max_upload_mb: 2 })
    const large = await send('large.txt', 'x'.repeat(1.5 * 1024 ** 2))
    await expect(opened(ctx, large)).resolves.toMatchObject({ name: 'large.txt' })
    await expect(opened(ctx, large, { course: { max_upload_mb: 1 } })).rejects.toMatchObject(wrong('uploads', 'The limit is 1 MB.'))
    await expect(opened(ctx, large, { maxKb: 512 })).rejects.toMatchObject(wrong('uploads', 'The limit is 512 KB.'))
    await expect(opened(ctx, large, { only: pictures, field: 'picture' })).rejects.toMatchObject(wrong('picture', 'Use JPG, JPEG, PNG, GIF or WEBP.'))

    const refused = [
      ['page.html', '<html></html>'],
      ['page.txt', '<!-- x --> <script>alert(1)</script>'],
      ['tool.exe', 'MZ\0\0'],
      ['essay.docx', 'MZ\0\0\0'],
      ['picture.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
      ['noending', 'text'],
    ] as const
    for (const [name, content] of refused) await expect(opened(ctx, await send(name, content)), name).rejects.toMatchObject(wrong('uploads', 'not an allowed type'))
    // Called a picture, and is none.
    await expect(opened(ctx, await send('x.png', 'just text'), { only: pictures })).rejects.toMatchObject(wrong('uploads', 'not the right type'))
  })
})

it('knows a file by its first bytes', () => {
  const type = (start: string, name: string) => typeOf(Buffer.from(start, 'latin1'), name)
  expect(type('\xff\xd8\xff\xe0', 'a.png')).toBe('image/jpeg')
  expect(type('%PDF-1.7', 'a.pdf')).toBe('application/pdf')
  expect(type('RIFF1234WEBP', 'a.webp')).toBe('image/webp')
  expect(type('RIFF1234AVI ', 'a.avi')).toBeNull()
  expect(type('ID3\x03', 'a.mp3')).toBe('audio/mpeg')
  expect(type('\0\0\0\x18ftypM4A ', 'a.m4a')).toBe('audio/mp4')
  expect(type('a;b\n1;2', 'a.csv')).toBe('text/csv')
  expect(type('a < b and <c', 'notes.md')).toBe('text/plain')
  expect(type('', 'empty.txt')).toBe('text/plain')
})

it('cleans names', () => {
  expect(cleanName('../../etc/passwd')).toBe('....etcpasswd')
  expect(cleanName('a\r\nb\u202e.txt')).toBe('ab.txt')
  expect(cleanName('///')).toBe('file')
  expect(cleanName(`${'é'.repeat(300)}.docx`)).toMatch(/^é{250}\.docx$/)
  expect(() => onDisk('../secret')).toThrow('leads out')
  expect(() => onDisk('')).toThrow('leads out')
})

describe('files', () => {
  it('go with their content once the change is saved', async () => {
    const file = await files.write(ctx, { to, collection: 'files', name: 'a.txt', content: Buffer.from('hello'), by: ctx.user.id })
    await inTransaction(ctx, async (ctx) => {
      await files.remove(ctx, file)
      throw new Error('no')
    }).catch(() => {})
    expect(existsSync(onDisk(file.path))).toBe(true)
    await inTransaction(ctx, (ctx) => files.remove(ctx, file))
    expect([existsSync(onDisk(file.path)), await files.of(ctx, 'activity', 5)]).toEqual([false, []])
  })

  it('are copied with their own content', async () => {
    const file = await files.write(ctx, { to, collection: 'files', name: 'a.txt', content: Buffer.from('hello'), by: ctx.user.id })
    const copy = await files.copy(ctx, file, ['activity', 6])
    await files.remove(ctx, file)
    expect(copy).toMatchObject({ attachable_id: 6, name: 'a.txt', uploaded_by: ctx.user.id })
    expect(readFileSync(onDisk(copy.path), 'utf8')).toBe('hello')
  })
})

it('keeps the pictures of a text as long as the text shows them', async () => {
  const one = await bodyImages.append(ctx, to, 'Look:', { upload: await send('sun.png', png), alt: 'The [sun]\n' })
  const both = await bodyImages.append(ctx, to, one, { upload: await send('moon.png', png) })
  const [sun, moon] = await files.of(ctx, 'activity', 5)
  if (!sun || !moon) throw new Error('Two pictures were stored.')
  expect(both).toBe(`Look:\n\n![The \\[sun\\]](/files/${sun.id})\n\n![](/files/${moon.id})`)

  const copied = await bodyImages.copy(ctx, to, ['activity', 6], both)
  const [first, second] = await files.of(ctx, 'activity', 6)
  expect(copied).toBe(`Look:\n\n![The \\[sun\\]](/files/${first?.id})\n\n![](/files/${second?.id})`)

  await bodyImages.prune(ctx, to, `![](/files/${moon.id}) and ![](/files/${sun.id}0)`)
  expect((await files.of(ctx, 'activity', 5)).map((file) => file.id)).toEqual([moon.id])
})

it('replaces the pictures of the site', async () => {
  await siteImages.store(ctx, 'logo', await send('a.png', png))
  const first = await siteImages.url(ctx, 'logo')
  await siteImages.store(ctx, 'logo', await send('b.png', png))
  expect(inFolder('site')).toHaveLength(1)
  expect(await siteImages.url(ctx, 'logo')).not.toBe(first)
  await expect(siteImages.store(ctx, 'favicon', await send('a.txt', 'x'))).rejects.toMatchObject(wrong('favicon', 'Use PNG or ICO.'))
  await siteImages.remove(ctx, 'logo')
  expect([inFolder('site'), await siteImages.url(ctx, 'logo')]).toEqual([[], null])
})
