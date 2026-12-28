import { useEffect, useId, useRef, useState } from 'react'
import { sizeLabel } from '../../shared/files.ts'
import { useSite } from '../app/start.ts'
import { type Uploaded, upload } from '../app/upload.ts'
import { type Bound, ErrorText, Field, type FieldText } from './field.tsx'
import { useFormAround } from './form.tsx'
import { Icon } from './icon.tsx'

/** The form holds only the notes of the server, and people want to read a name. */
const known = new Map<string, Uploaded>()

/**
 * Files go up as soon as they are chosen, and the form waits for them. The value is what shared/files.ts calls an upload, or null;
 * with multiple it is a list: uploads(5) in the schema, files.store on the server. maxMb is the limit of the course, if it has its own, and 0.5 is 512 KB.
 */
export function FileField({
  multiple,
  accept,
  maxMb,
  prepare,
  max,
  disabled,
  name,
  value,
  onChange,
  description,
  error,
  ...text
}: FieldText &
  Bound<string | string[] | null> & {
    multiple?: boolean
    /** '.pdf,.docx' or 'image/*'. Helps to choose; the server looks at the content. */
    accept?: string
    maxMb?: number
    /** Changes a file before it goes up, such as making a picture smaller. */
    prepare?: (file: File) => Promise<File>
    /** At most this many files. */
    max?: number
    disabled?: boolean
    className?: string
  }) {
  const site = useSite()
  const limit = (maxMb ?? site.maxUploadMb) * 1024 * 1024
  const form = useFormAround()
  const own = useId()
  const input = useRef<HTMLInputElement>(null)
  const [going, setGoing] = useState<{ name: string; percent: number } | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const stop = useRef<AbortController>(null)
  const chosen: string[] = Array.isArray(value) ? value : value ? [value] : []

  // Leaving the page ends what is still on its way.
  useEffect(() => () => stop.current?.abort(), [])

  const send = async (picked: File[]) => {
    if (!picked.length) return
    const wrong: string[] = []
    let done = multiple ? chosen : []
    const abort = new AbortController()
    stop.current = abort
    form?.hold(own, true)
    try {
      for (const file of picked) {
        if (max && done.length >= max) {
          wrong.push(`You can add ${max} ${max === 1 ? 'file' : 'files'} at most.`)
          break
        }
        if (file.size > limit) {
          wrong.push(`${file.name} is larger than ${sizeLabel(limit)}.`)
          continue
        }
        setGoing({ name: file.name, percent: 0 })
        try {
          const sent = await upload(prepare ? await prepare(file) : file, (percent) => setGoing({ name: file.name, percent }), abort.signal)
          known.set(sent.upload, sent)
          done = multiple ? [...done, sent.upload] : [sent.upload]
          onChange?.(multiple ? done : (done[0] ?? null))
        } catch (error) {
          if (abort.signal.aborted) break
          wrong.push(`${file.name}: ${(error as Error).message}`)
        }
      }
    } finally {
      form?.hold(own, false)
      setGoing(null)
      setFailed(wrong)
      // Empty, so the same file can be chosen again after it failed.
      if (input.current) input.current.value = ''
    }
  }

  return (
    <Field {...text} error={error} description={description ?? `Up to ${sizeLabel(limit)} each.`}>
      {(control) => (
        <div className="flex min-w-0 flex-col gap-2">
          <input
            {...control}
            ref={input}
            type="file"
            name={name}
            multiple={multiple}
            accept={accept}
            disabled={disabled || going !== null}
            // The browser would ask for a file although one has gone up already.
            required={control.required && !chosen.length}
            onChange={(event) => send([...(event.target.files ?? [])])}
            className="file-box"
          />
          {going && (
            <div className="flex items-center gap-3 text-sm text-muted">
              <div className="strand flex-1" role="progressbar" aria-label={`Uploading ${going.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={going.percent}>
                <div className="strand-done" style={{ width: `${going.percent}%` }} />
              </div>
              <span className="tabular-nums">Uploading {going.percent}%</span>
              <button type="button" onClick={() => stop.current?.abort()} className="rounded-sm text-accent-content hover:underline">
                Stop
              </button>
            </div>
          )}
          {chosen.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {chosen.map((note) => {
                const file = known.get(note)
                return (
                  <li key={note} className="flex items-center gap-3 py-1.5 ps-4 pe-2 text-sm">
                    <Icon name="paper-clip" size={20} className="text-muted" />
                    <span className="min-w-0 flex-1 truncate text-ink">{file?.name ?? 'File'}</span>
                    <span className="shrink-0 text-muted">{file && sizeLabel(file.size)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${file?.name ?? 'file'}`}
                      disabled={disabled}
                      onClick={() => {
                        onChange?.(multiple ? chosen.filter((one) => one !== note) : null)
                        input.current?.focus()
                      }}
                      className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted hover:bg-sunk-strong hover:text-ink"
                    >
                      <Icon name="x-mark" size={16} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <div aria-live="polite">
            {failed.map((message) => (
              <ErrorText key={message}>{message}</ErrorText>
            ))}
          </div>
        </div>
      )}
    </Field>
  )
}
