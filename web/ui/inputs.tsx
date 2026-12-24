import { type ComponentProps, type ReactNode, useId, useState } from 'react'
import { cx } from './cx.ts'
import { type Bound, ErrorText, Field, FieldGroup, type FieldText } from './field.tsx'
import { Icon, type IconName } from './icon.tsx'

type Common<Tag extends 'input' | 'textarea' | 'select'> = FieldText & Bound & Omit<ComponentProps<Tag>, 'value' | 'onChange' | 'name' | 'size'>

const split = <Props extends FieldText & { id?: string; className?: string }>({ label, hideLabel, description, help, error, required, id, className, ...rest }: Props) =>
  [{ label, hideLabel, description, help, error, required, id, className }, rest] as const

/** One line of text, a number, an address, a date. type="number" gives a number, or null when it is empty. A password can be shown. */
export function Input({
  icon,
  size,
  inputClass,
  ...props
}: Common<'input'> & { icon?: IconName; size?: 'sm' /** For the box itself, such as max-w-32. className is for the whole field. */; inputClass?: string }) {
  const [text, { value, onChange, type = 'text', ...rest }] = split(props)
  const [shown, setShown] = useState(false)
  // What is typed on the way to a number ("1.") would be lost when only the number is kept.
  const [typed, setTyped] = useState('')
  const number = type === 'number'
  const now = number ? (typed !== '' && Number(typed) === value ? typed : (value ?? '')) : (value ?? '')

  return (
    <Field {...text}>
      {(control) => (
        <div className={cx('relative min-w-0', inputClass)}>
          {icon && <Icon name={icon} size={20} className={cx('pointer-events-none absolute start-2.5 text-muted', size === 'sm' ? 'top-1.5' : 'top-2.5')} />}
          <input
            {...rest}
            {...control}
            type={type === 'password' && shown ? 'text' : type}
            value={now as string}
            onChange={(event) => {
              if (number) setTyped(event.target.value)
              onChange?.(number ? (event.target.value === '' ? null : event.target.valueAsNumber) : event.target.value)
            }}
            className={cx('control', size === 'sm' ? 'h-8 px-2.5 text-sm' : 'h-10 px-3', icon && 'ps-10', type === 'password' && 'pe-11')}
          />
          {type === 'password' && (
            <button
              type="button"
              aria-pressed={shown}
              aria-label="Show the password"
              onClick={() => setShown(!shown)}
              className="absolute end-1 top-1 flex size-8 items-center justify-center rounded-control text-muted hover:bg-sunk-strong hover:text-ink"
            >
              <Icon name={shown ? 'eye-slash' : 'eye'} size={20} />
            </button>
          )}
        </div>
      )}
    </Field>
  )
}

export function Textarea({ rows = 4, ...props }: Common<'textarea'>) {
  const [text, { value, onChange, ...rest }] = split(props)
  return (
    <Field {...text}>
      {(control) => (
        <textarea
          {...rest}
          {...control}
          rows={rows}
          value={(value as string) ?? ''}
          onChange={(event) => onChange?.(event.target.value)}
          className="control resize-y px-3 py-2 leading-relaxed"
        />
      )}
    </Field>
  )
}

export type Option<Value extends string | number = string | number> = { value: Value; label: string; disabled?: boolean; description?: ReactNode }

/** options: [{ value, label }] or { value: 'Label' }. empty is the first line for "nothing chosen", and gives null. The value keeps its type: a number stays a number. */
export function Select({
  options,
  empty,
  size,
  selectClass,
  children,
  ...props
}: Common<'select'> & { options?: Option[] | Record<string, string>; empty?: string; size?: 'sm' /** For the box itself, such as max-w-60. */; selectClass?: string }) {
  const [text, { value, onChange, ...rest }] = split(props)
  const list = Array.isArray(options) ? options : Object.entries(options ?? {}).map(([key, label]): Option => ({ value: key, label }))
  return (
    <Field {...text}>
      {(control) => (
        <select
          {...rest}
          {...control}
          value={(value as string | null) ?? ''}
          onChange={(event) => {
            const chosen = event.target.value
            onChange?.(empty !== undefined && chosen === '' ? null : (list.find((option) => String(option.value) === chosen)?.value ?? chosen))
          }}
          className={cx('control', size === 'sm' ? 'h-8 ps-2.5 text-sm' : 'h-10 ps-3', selectClass)}
        >
          {empty !== undefined && <option value="">{empty}</option>}
          {list.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
          {children}
        </select>
      )}
    </Field>
  )
}

type ChoiceProps = { label: ReactNode; description?: ReactNode; disabled?: boolean; error?: string; className?: string; hideLabel?: boolean }

function Choice({
  kind,
  label,
  description,
  error,
  className,
  hideLabel,
  partly = false,
  ...rest
}: ChoiceProps & { kind: 'checkbox' | 'radio' | 'switch'; partly?: boolean } & ComponentProps<'input'>) {
  const id = useId()
  return (
    <div className={cx('field-choice', className)}>
      <div className="flex items-start gap-2.5">
        {/* The box is as high as a line of the label. */}
        <span className="flex h-6 shrink-0 items-center">
          <input
            {...rest}
            ref={(input) => {
              if (input) input.indeterminate = partly
            }}
            id={id}
            type={kind === 'radio' ? 'radio' : 'checkbox'}
            role={kind === 'switch' ? 'switch' : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={cx(description ? `${id}-description` : '', error ? `${id}-error` : '') || undefined}
            className={kind === 'switch' ? 'switch' : 'choice'}
          />
        </span>
        <span className={cx('min-w-0 wrap-anywhere', hideLabel && 'sr-only')}>
          <label htmlFor={id}>{label}</label>
          {description && (
            <span id={`${id}-description`} className="block text-sm text-muted">
              {description}
            </span>
          )}
        </span>
      </div>
      <ErrorText id={`${id}-error`} className="mt-1">
        {error}
      </ErrorText>
    </div>
  )
}

type YesNo = ChoiceProps & Bound<boolean> & { required?: boolean; autoFocus?: boolean }

/** Yes or no. partly: some of the things it stands for are chosen. */
export function Checkbox({ value, onChange, ...props }: YesNo & { partly?: boolean }) {
  return <Choice kind="checkbox" {...props} checked={value ?? false} onChange={(event) => onChange?.(event.target.checked)} />
}

/** Yes or no that works at once, without a Save button. */
export function Switch({ value, onChange, ...props }: YesNo) {
  return <Choice kind="switch" {...props} checked={value ?? false} onChange={(event) => onChange?.(event.target.checked)} />
}

type Choices = { options: Option[] | Record<string, string>; className?: string /** Beside each other instead of below. */; inline?: boolean; disabled?: boolean }
const listOf = (options: Choices['options']): Option[] => (Array.isArray(options) ? options : Object.entries(options).map(([value, label]) => ({ value, label })))

/** One of a few. */
export function RadioGroup({ options, inline, disabled, name, value, onChange, ...text }: FieldText & Bound & Choices) {
  const own = useId()
  return (
    <FieldGroup {...text}>
      <div className={cx('flex gap-x-6 gap-y-2', inline ? 'flex-wrap' : 'flex-col')}>
        {listOf(options).map((option) => (
          <Choice
            key={option.value}
            kind="radio"
            name={name ?? own}
            label={option.label}
            description={option.description}
            disabled={disabled || option.disabled}
            checked={String(value) === String(option.value)}
            onChange={() => onChange?.(option.value)}
          />
        ))}
      </div>
    </FieldGroup>
  )
}

/** Any of a few. The value is a list. */
export function CheckboxGroup({ options, inline, disabled, name: _name, value, onChange, ...text }: FieldText & Bound<(string | number)[]> & Choices) {
  const chosen = value ?? []
  return (
    <FieldGroup {...text}>
      <div className={cx('flex gap-x-6 gap-y-2', inline ? 'flex-wrap' : 'flex-col')}>
        {listOf(options).map((option) => (
          <Choice
            key={option.value}
            kind="checkbox"
            label={option.label}
            description={option.description}
            disabled={disabled || option.disabled}
            checked={chosen.includes(option.value)}
            onChange={(event) => onChange?.(event.target.checked ? [...chosen, option.value] : chosen.filter((one) => one !== option.value))}
          />
        ))}
      </div>
    </FieldGroup>
  )
}

/**
 * A date with a time, in the person's own time zone: '2026-12-24T18:30', or null. The server makes UTC of it (time.toUtc),
 * and sends it back in the same form for editing. To show a moment use <Time>.
 */
export function DateTimeField(props: Common<'input'> & { date?: boolean }) {
  const { date, onChange, value, ...rest } = props
  return (
    <Input
      {...rest}
      type={date ? 'date' : 'datetime-local'}
      // The browser takes years of six digits, the database does not.
      max={rest.max ?? (date ? '9999-12-31' : '9999-12-31T23:59')}
      inputClass={date ? 'max-w-48' : 'max-w-64'}
      // Some servers send seconds along, and the box would show them.
      value={typeof value === 'string' ? value.slice(0, date ? 10 : 16) : value}
      onChange={(text: string) => onChange?.(text === '' ? null : text)}
    />
  )
}
