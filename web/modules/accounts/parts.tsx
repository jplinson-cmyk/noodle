import { browserSupportsWebAuthn } from '@simplewebauthn/browser'
import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import { confirmPasswordForm, type PasswordRules, type ProfileField } from '../../../shared/accounts.ts'
import { trpc } from '../../app/api.ts'
import { useSite } from '../../app/start.ts'
import { type BoundForm, Checkbox, DateTimeField, Form, Heading, Input, PageHeader, Select, Submit, Textarea, useForm } from '../../ui/index.ts'

export const hasPasskeys = browserSupportsWebAuthn()

/** For password managers, so what they make up is taken. */
const inTheirWords = (rules: PasswordRules | undefined) =>
  rules?.min ? { passwordrules: `minlength: ${rules.min};${rules.mixed ? ' required: lower; required: upper; required: digit; required: special;' : ''}` } : {}

/** A new password, typed twice. */
export function NewPassword({ form, rules, label = 'Password', again = 'Confirm password' }: { form: BoundForm; rules?: PasswordRules; label?: string; again?: string }) {
  const both = { type: 'password', required: true, autoComplete: 'new-password', ...inTheirWords(rules) }
  return (
    <>
      <Input label={label} {...both} {...form.field('password')} />
      <Input label={again} {...both} {...form.field('password_confirmation')} />
    </>
  )
}

/** The extra profile fields of this site. locks: what only site staff may change is there to read. */
export function ExtraFields({ form, fields, locks }: { form: BoundForm; fields: ProfileField[]; locks?: boolean }) {
  return fields.map((field) => {
    const props = { label: field.name, disabled: locks && field.locked, required: field.required, ...form.field(`custom.${field.shortname}`) }
    if (field.type === 'checkbox') return <Checkbox key={field.id} {...props} />
    if (field.type === 'textarea') return <Textarea key={field.id} rows={4} maxLength={5000} {...props} />
    if (field.type === 'menu')
      return (
        <Select key={field.id} empty="Choose" options={field.options.map((value) => ({ value, label: value }))} {...props} onChange={(value) => props.onChange?.(value ?? '')} />
      )
    if (field.type === 'date') return <DateTimeField key={field.id} date {...props} onChange={(value) => props.onChange?.(value ?? '')} />
    return <Input key={field.id} maxLength={255} {...props} />
  })
}

/** Before security settings show, the password is asked for once more. The page then asks for its data again. */
export function ConfirmPassword() {
  const form = useForm(confirmPasswordForm, trpc.accounts.confirmPassword.mutationOptions(), { values: { password: '' } })
  return (
    <Form form={form} className="flex max-w-sm flex-col gap-6">
      <div>
        <Heading>Confirm your password</Heading>
        <p className="mt-1 text-muted">This keeps your account safe. We ask before showing security settings.</p>
      </div>
      <Input label="Password" type="password" required autoComplete="current-password" {...form.field('password')} />
      <div>
        <Submit>Continue</Submit>
      </div>
    </Form>
  )
}

/** The pages under "Your settings". */
export function SettingsPage({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  const { colourModes } = useSite()
  const pages = [
    { label: 'Profile', url: '/settings/profile' },
    { label: 'Password', url: '/settings/security' },
    ...(colourModes ? [{ label: 'Light or dark', url: '/settings/appearance' }] : []),
  ]
  return (
    <>
      <PageHeader title="Your settings" tabTitle={title} />
      <div className="grid gap-8 md:grid-cols-[12rem_minmax(0,1fr)]">
        <nav aria-label="Settings">
          <ul className="flex gap-1 overflow-x-auto md:flex-col">
            {pages.map(({ label, url }) => (
              <li key={url}>
                <NavLink to={url} className="pill">
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <section className="max-w-lg">
          <Heading>{title}</Heading>
          {text && <p className="mt-1 text-muted">{text}</p>}
          <div className="mt-6">{children}</div>
        </section>
      </div>
    </>
  )
}
