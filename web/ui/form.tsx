import { type UseMutationOptions, useMutation } from '@tanstack/react-query'
import { type ComponentProps, createContext, type ReactNode, use, useEffect, useRef, useState } from 'react'
import type { z } from 'zod'
import { failure } from '../app/failure.ts'
import { Alert } from './bits.tsx'
import { Button, type ButtonProps } from './button.tsx'
import { cx } from './cx.ts'
import type { Bound } from './field.tsx'
import { toast } from './toast.tsx'

type Values = Record<string, any>
type Errors = Record<string, string>

/** What a part of a form needs: the fields, and nothing about where they are sent. */
export type BoundForm<Fields extends Values = Values> = {
  values: Fields
  errors: Errors
  /** <Input label="Title" required {...form.field('title')} />. A part inside: form.field('rows.0.title'). */
  field<Name extends keyof Fields & string>(name: Name): Bound<Fields[Name]>
  field(name: string): Bound
  set<Name extends keyof Fields & string>(name: Name, value: Fields[Name]): void
  set(name: string, value: unknown): void
  /** The same form, looked at from one of its parts: form.part('settings').field('body') is form.field('settings.body'). */
  part<Name extends keyof Fields & string>(name: Name): BoundForm<Fields[Name] extends Values ? Fields[Name] : Values>
  part(name: string): BoundForm
}

export type Form<Fields extends Values = Values, Result = unknown> = BoundForm<Fields> & {
  /** What is wrong with the whole, or with a field that is not on the page. */
  problem: string | null
  busy: boolean
  /** Checks and sends. extra goes over the values, for a second button: form.submit({ draft: true }). False when something is wrong. */
  submit(extra?: Partial<Fields>): Promise<{ result: Result } | false>
  /** Back to the start, or to these values. */
  reset(values?: Fields): void
  /** Uploads that are not finished hold the form back. */
  hold(by: string, waiting: boolean): void
  element: React.RefObject<HTMLFormElement | null>
}

const read = (from: unknown, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (value as Values | null | undefined)?.[key], from)

const write = (into: any, [key, ...rest]: string[], value: unknown): any => {
  if (key === undefined) return value
  const copy = Array.isArray(into) ? [...into] : { ...into }
  copy[key] = write(copy[key], rest, value)
  return copy
}

/** Without the errors of what was changed, of what holds it and of what is inside it. */
const without = (errors: Errors, name: string): Errors =>
  Object.fromEntries(Object.entries(errors).filter(([key]) => key !== name && !key.startsWith(`${name}.`) && !name.startsWith(`${key}.`)))

function partOf(form: BoundForm, at: string): BoundForm {
  const inside = (name: string) => `${at}.${name}`
  return {
    values: (read(form.values, at) as Values) ?? {},
    errors: Object.fromEntries(Object.entries(form.errors).flatMap(([key, text]) => (key.startsWith(`${at}.`) ? [[key.slice(at.length + 1), text]] : []))),
    field: (name: string) => form.field(inside(name)),
    set: (name: string, value: unknown) => form.set(inside(name), value),
    part: (name: string) => partOf(form, inside(name)),
  } as BoundForm
}

/**
 * const form = useForm(courseSchema, trpc.courses.change.mutationOptions(), {
 *   values: course, input: (values) => ({ id, ...values }), done: () => navigate('/courses'), saved: 'Saved.' })
 * <Form form={form}> ... <Submit>Save</Submit></Form>
 *
 * The schema is the one of the server, from shared/. The values are sent as they were typed, because the server reads them with it again.
 */
export function useForm<Schema extends z.ZodType<any, any>, Input = z.input<Schema>, Result = unknown>(
  schema: Schema,
  mutation: UseMutationOptions<Result, any, Input, any>,
  options: {
    values: z.input<Schema>
    input?: (values: z.input<Schema>) => Input
    done?: (result: Result, values: z.input<Schema>) => unknown
    /** A short message when it worked. */
    saved?: string
  },
): Form<z.input<Schema> & Values, Result> {
  const [values, setValues] = useState<Values>(options.values)
  // A page shows what it read before and asks again. A form that nobody has touched follows the answer, one that somebody is filling in stays as it is.
  const given = JSON.stringify(options.values)
  const [follows, setFollows] = useState(given)
  const changes = useRef(0)
  if (given !== follows) {
    setFollows(given)
    if (changes.current === 0) setValues(options.values)
  }
  const [errors, setErrors] = useState<Errors>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [holding, setHolding] = useState<string[]>([])
  const element = useRef<HTMLFormElement>(null)
  // Two quick presses come before React has drawn the disabled button.
  const sending = useRef(false)
  const { mutateAsync, isPending } = useMutation(mutation)

  const refuse = (found: Errors, message: string | null) => {
    setErrors(found)
    setProblem(message)
    showFirst(element)
    return false as const
  }

  const form: Form<Values, Result> = {
    values,
    errors,
    problem,
    busy: isPending || holding.length > 0,
    element,
    field: (name: string) => ({ name, value: read(values, name), error: errors[name], onChange: (value: unknown) => form.set(name, value) }),
    set(name: string, value: unknown) {
      changes.current++
      setValues((now) => write(now, name.split('.'), value))
      setErrors((now) => without(now, name))
    },
    part: (name: string) => partOf(form, name),
    async submit(extra) {
      if (sending.current || holding.length) return false
      const now = { ...values, ...extra }
      const checked = schema.safeParse(now)
      if (!checked.success) {
        const found: Errors = {}
        for (const issue of checked.error.issues) found[issue.path.join('.')] ??= issue.message
        return refuse(found, found[''] ?? null)
      }
      sending.current = true
      const sent = changes.current
      try {
        const result = await mutateAsync(options.input ? options.input(now as z.input<Schema>) : (now as Input))
        setErrors({})
        setProblem(null)
        // Unless somebody typed on while it was sent.
        if (changes.current === sent) changes.current = 0
        if (options.saved) toast(options.saved, 'success')
        await options.done?.(result, now as z.input<Schema>)
        return { result }
      } catch (error) {
        const { fields, message } = failure(error)
        return refuse(fields, Object.keys(fields).length ? null : message)
      } finally {
        sending.current = false
      }
    },
    reset(next = options.values) {
      changes.current = 0
      setValues(next)
      setErrors({})
      setProblem(null)
    },
    hold: (by, waiting) => setHolding((now) => (waiting ? [...now.filter((one) => one !== by), by] : now.filter((one) => one !== by))),
  }
  return form as Form<z.input<Schema> & Values, Result>
}

/** After a failed save: open the parts that hold an error and go to the first one. */
function showFirst(element: React.RefObject<HTMLFormElement | null>) {
  setTimeout(() => {
    const wrong = [...(element.current?.querySelectorAll<HTMLElement>('[aria-invalid="true"], [data-invalid]') ?? [])]
    for (const one of wrong) one.closest('details')?.setAttribute('open', '')
    const first = wrong[0] ?? element.current?.querySelector<HTMLElement>('[role="alert"]')
    const target = first?.matches('[data-invalid]') ? (first.querySelector<HTMLElement>('input, select, textarea, button') ?? first) : first
    target?.focus()
  })
}

const FormContext = createContext<Form<any, any> | null>(null)
/** The form around this field, if there is one. */
export const useFormAround = () => use(FormContext)

/** Errors of fields that are not on the page would be silent, so they stand above the form. */
function Problems({ form }: { form: Form<any, any> }) {
  const [lost, setLost] = useState<string[]>([])
  useEffect(() => {
    const shown = [...(form.element.current?.querySelectorAll('.text-error') ?? [])].map((error) => error.textContent?.trim())
    setLost([...new Set(Object.values(form.errors as Errors))].filter((text) => text !== form.problem && !shown.includes(text)))
  }, [form.errors, form.problem, form.element])
  const all = [...(form.problem ? [form.problem] : []), ...lost]
  if (!all.length) return null
  return (
    <Alert tone="danger" role="alert" tabIndex={-1}>
      {all.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </Alert>
  )
}

/** The kit's own <form>: sends with Enter, shows what is wrong. className sets how the fields stand; the rule is one below the other. */
export function Form({ form, className, children, ...rest }: { form: Form<any, any>; children: ReactNode } & Omit<ComponentProps<'form'>, 'onSubmit'>) {
  return (
    <FormContext value={form}>
      <form
        ref={form.element}
        noValidate
        className={className ?? 'flex flex-col gap-6'}
        onSubmit={(event) => {
          event.preventDefault()
          // A form in a dialog must not send the form of the page around it.
          event.stopPropagation()
          form.submit()
        }}
        {...rest}
      >
        <Problems form={form} />
        {children}
      </form>
    </FormContext>
  )
}

/** The button of a form. It waits while the form is sent and while a file is on its way. */
export function Submit({ children = 'Save', className, ...rest }: ButtonProps) {
  const form = use(FormContext)
  return (
    <Button type="submit" variant="primary" busy={form?.busy} className={cx(className)} {...rest}>
      {children}
    </Button>
  )
}
