import { type ClipboardEvent, type DragEvent, useId, useRef, useState } from 'react'
import { useSite } from '../app/start.ts'
import { upload } from '../app/upload.ts'
import { Button } from './button.tsx'
import { type Bound, ErrorText, Field, type FieldText } from './field.tsx'
import { useFormAround } from './form.tsx'
import type { IconName } from './icon.tsx'
import { Markdown } from './markdown.tsx'

/**
 * Text in Markdown with buttons and a preview. onPicture turns on pictures: it stores the upload where the text belongs, so that
 * who may read the text may see the picture, and gives its address (files.url). Without it there is no picture button.
 */
export function MarkdownField({
  rows = 8,
  maxLength,
  disabled,
  placeholder,
  onPicture,
  name,
  value,
  onChange,
  error,
  ...text
}: FieldText &
  Bound<string | null> & {
    rows?: number
    maxLength?: number
    disabled?: boolean
    placeholder?: string
    onPicture?: (upload: string) => Promise<string>
    className?: string
  }) {
  const site = useSite()
  const form = useFormAround()
  const own = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [previewing, setPreviewing] = useState(false)
  const [sending, setSending] = useState<number | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // The text as it is now: a picture arrives while somebody goes on writing.
  const latest = useRef(value ?? '')
  latest.current = value ?? ''

  /** Puts text over a part of it and selects something in the result. */
  const put = (from: number, to: number, put: string, select: [number, number]) => {
    const now = latest.current
    const next = now.slice(0, from) + put + now.slice(to)
    latest.current = next
    onChange?.(next)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(...select)
    })
  }
  const wrap = (before: string, after = before) => {
    const { selectionStart: from, selectionEnd: to } = area.current as HTMLTextAreaElement
    put(from, to, before + latest.current.slice(from, to) + after, [from + before.length, to + before.length])
  }
  const prefix = (mark: string) => {
    const { selectionStart, selectionEnd: to } = area.current as HTMLTextAreaElement
    const from = latest.current.lastIndexOf('\n', selectionStart - 1) + 1
    const lines = latest.current
      .slice(from, to)
      .split('\n')
      .map((line) => mark + line)
      .join('\n')
    put(from, to, lines, [from + lines.length, from + lines.length])
  }

  const addPicture = async (file: File) => {
    if (!onPicture || sending !== null) return
    setFailed(null)
    if (file.size > site.maxUploadMb * 1024 * 1024) return setFailed(`${file.name} is larger than ${site.maxUploadMb} MB.`)
    setSending(0)
    form?.hold(own, true)
    try {
      const address = await onPicture((await upload(file, setSending)).upload)
      const at = area.current?.selectionStart ?? latest.current.length
      const alt = file.name.replace(/\.[^.]+$/, '').replace(/[[\]\\]/g, ' ')
      // The description is selected, because the name of a file seldom says what is to be seen.
      put(at, at, `![${alt}](${address})`, [at + 2, at + 2 + alt.length])
    } catch (error) {
      setFailed((error as Error).message)
    } finally {
      form?.hold(own, false)
      setSending(null)
    }
  }
  /** Pasted or dropped pictures. Anything else goes the usual way. */
  const take = (event: ClipboardEvent | DragEvent, files: FileList) => {
    const picture = [...files].find((file) => file.type.startsWith('image/'))
    if (!onPicture || !picture) return
    event.preventDefault()
    addPicture(picture)
  }

  const tool = (label: string, icon: IconName, press: () => void) => (
    <Button size="sm" variant="ghost" icon={icon} aria-label={label} title={label} disabled={previewing || disabled} onClick={press} />
  )

  return (
    <Field {...text} error={error}>
      {(control) => (
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="control-frame">
            <fieldset className="flex flex-wrap items-center gap-1 border-b border-line bg-sunk p-1" aria-label="Formatting">
              {tool('Heading', 'h2', () => prefix('## '))}
              {tool('Bold', 'bold', () => wrap('**'))}
              {tool('Italic', 'italic', () => wrap('_'))}
              {tool('Link', 'link', () => wrap('[', '](https://)'))}
              {tool('List', 'list-bullet', () => prefix('- '))}
              {onPicture && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="photo"
                    busy={sending !== null}
                    aria-label="Picture"
                    title="Picture"
                    disabled={previewing || disabled}
                    onClick={() => picker.current?.click()}
                  />
                  <input
                    ref={picker}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    aria-label="Choose a picture"
                    tabIndex={-1}
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) addPicture(file)
                    }}
                  />
                </>
              )}
              {sending !== null && (
                <span role="status" className="text-sm text-muted">
                  Uploading {sending}%
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon="eye"
                className="ms-auto"
                aria-pressed={previewing}
                onClick={() => {
                  setPreviewing(!previewing)
                  if (previewing) requestAnimationFrame(() => area.current?.focus())
                }}
              >
                Preview
              </Button>
            </fieldset>
            <textarea
              {...control}
              ref={area}
              name={name}
              rows={rows}
              maxLength={maxLength}
              disabled={disabled}
              placeholder={placeholder}
              value={value ?? ''}
              onChange={(event) => onChange?.(event.target.value)}
              onPaste={(event) => take(event, event.clipboardData.files)}
              onDrop={(event) => take(event, event.dataTransfer.files)}
              hidden={previewing}
              className="block w-full resize-y bg-transparent px-3 py-2.5 leading-relaxed text-ink outline-none"
            />
            {/* A long preview scrolls with the keyboard */}
            {previewing && <Markdown text={value} tabIndex={0} role="region" aria-label="Preview" className="min-h-40 px-3 py-2.5" />}
          </div>
          <p className="text-xs text-muted">You can use Markdown. HTML is removed.</p>
          <div aria-live="polite">
            <ErrorText>{failed}</ErrorText>
          </div>
        </div>
      )}
    </Field>
  )
}
