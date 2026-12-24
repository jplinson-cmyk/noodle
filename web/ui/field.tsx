import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'
import { Help } from './tooltip.tsx'

/** What form.field('title') gives and every field takes. onChange gets the new value, not an event. */
export type Bound<Value = any> = { name?: string; value?: Value; onChange?: (value: any) => void; error?: string }

export type FieldText = {
  /** Every field has one. hideLabel keeps it for screen readers only. */
  label: string
  hideLabel?: boolean
  /** Stands under the field. */
  description?: ReactNode
  /** Opens from a question mark beside the label. */
  help?: string
  error?: string
  required?: boolean
}

export function ErrorText({ id, children, className }: { id?: string; children?: ReactNode; className?: string }) {
  if (!children) return null
  return (
    <p id={id} className={cx('flex items-start gap-1.5 text-sm font-medium text-error', className)}>
      <Icon name="exclamation-circle" size={16} className="mt-0.5" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  )
}

const RequiredMark = () => (
  <span className="required-mark ms-0.5" role="img" aria-label="Required">
    {' '}
  </span>
)

/** Label, control, description and error of one field. The control gets the attributes that tie them together. */
export function Field({
  label,
  hideLabel,
  description,
  help,
  error,
  required,
  id: given,
  className,
  children,
}: FieldText & { id?: string; className?: string; children: (control: { id: string; required?: boolean; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const own = useId()
  const id = given ?? own
  const described = [description && `${id}-description`, error && `${id}-error`].filter(Boolean).join(' ')
  return (
    <div className={cx('field', className)}>
      <div className={cx('field-label flex min-w-0 items-center gap-1', hideLabel && 'sr-only')}>
        <label htmlFor={id} className="min-w-0 wrap-anywhere">
          {label}
        </label>
        {required && <RequiredMark />}
        {help && <Help label={`Help with ${label}`}>{help}</Help>}
      </div>
      {children({ id, required, 'aria-invalid': error ? true : undefined, 'aria-describedby': described || undefined })}
      {description && (
        <div id={`${id}-description`} className="text-sm text-muted">
          {description}
        </div>
      )}
      <ErrorText id={`${id}-error`}>{error}</ErrorText>
    </div>
  )
}

/** Like Field, for several controls under one name: a group of choices, or a row that is no single field. */
export function FieldGroup({ label, hideLabel, description, help, error, required, className, children }: FieldText & { className?: string; children: ReactNode }) {
  const id = useId()
  return (
    <fieldset aria-labelledby={id} aria-describedby={error ? `${id}-error` : undefined} data-invalid={error ? '' : undefined} className={cx('field', className)}>
      <div className={cx('field-label flex min-w-0 items-center gap-1', hideLabel && 'sr-only')}>
        <span id={id} className="min-w-0 wrap-anywhere">
          {label}
        </span>
        {required && <RequiredMark />}
        {help && <Help label={`Help with ${label}`}>{help}</Help>}
      </div>
      {/* What stands inside is one cell, so fields in it keep their label above. */}
      <div data-stacked className="flex min-w-0 flex-col gap-2">
        {children}
      </div>
      {description && <div className="text-sm text-muted">{description}</div>}
      <ErrorText id={`${id}-error`}>{error}</ErrorText>
    </fieldset>
  )
}

/** A part of a form that opens and closes. Open the first one. One with a required field starts open; the form opens any that holds an error. */
export function FormSection({ title, open = false, children }: { title: string; open?: boolean; children: ReactNode }) {
  const section = useRef<HTMLDivElement>(null)
  const [allOpen, setAllOpen] = useState(false)
  const siblings = () => [...(section.current?.parentElement?.querySelectorAll<HTMLDetailsElement>(':scope > .form-section > details') ?? [])]

  useEffect(() => {
    const details = section.current?.querySelector('details')
    if (details && (open || details.querySelector('[required]'))) details.open = true
    const count = () => setAllOpen(siblings().every((one) => one.open))
    count()
    // toggle does not bubble, so it is caught on its way down.
    window.addEventListener('toggle', count, true)
    return () => window.removeEventListener('toggle', count, true)
  }, [open])

  return (
    <div ref={section} className="form-section">
      <button
        type="button"
        className="form-section-all"
        onClick={() => {
          for (const one of siblings()) one.open = !allOpen
        }}
      >
        {allOpen ? 'Collapse all' : 'Expand all'}
      </button>
      <details>
        <summary>
          <span className="form-section-arrow flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content transition-transform">
            <Icon name="chevron-right" size={16} />
          </span>
          {title}
        </summary>
        <div>{children}</div>
      </details>
    </div>
  )
}
