import { useQuery } from '@tanstack/react-query'
import { type Addon, changeForm } from '../../../shared/addons.ts'
import { trpc } from '../../app/api.ts'
import { Alert, Checkbox, Form, Input, Load, Submit, Time, useForm } from '../../ui/index.ts'
import { Cancel, type Changed, DownloadsLink, InstallForm, Password } from './install.tsx'

export const questions = ['on', 'off', 'update', 'remove'] as const
export type Question = (typeof questions)[number]

export function titleOf(question: Question, { kind, name }: Addon): string {
  const isTheme = kind === 'theme'
  if (question === 'on') return isTheme ? `Use the theme ${name}` : `Turn on ${name}`
  if (question === 'off') return isTheme ? `Stop using the theme ${name}` : `Turn off ${name}`
  return question === 'update' ? `Update ${name}` : `Remove ${name}`
}

type Props = { addon: Addon; done: (changed: Changed) => void }

/** Says what will happen, and asks for the password. */
export function Ask({ question, ...props }: Props & { question: Question }) {
  if (question === 'update') return <Update {...props} />
  return <Change to={question} {...props} />
}

const Update = ({ addon, done }: Props) => (
  <div className="space-y-6">
    <p>
      Version {addon.version} is here now. Download the newer one, then choose it below. Settings and data stay. <DownloadsLink />
    </p>
    <InstallForm label="Zip file with the new version" description="At most 5 MB. Do not unpack it." button="Update" cancel done={done} />
  </div>
)

const words = {
  plugin: {
    on: ['Turn on', 'Noodle first checks its files. If something is wrong with them, it stays off and nothing changes.'],
    off: ['Turn off', 'Its settings and data stay, and come back when you turn it on again.'],
    remove: ['Remove', 'Its files are deleted here. Its data stays in the database, so nothing is lost when you install it again.'],
  },
  theme: {
    on: ['Use this theme', 'Everybody sees the site with these colours from then on. A brand colour or log in picture you chose yourself stays.'],
    off: ['Stop using', 'The site gets the look of Noodle back. The theme stays here, so you can use it again.'],
    remove: ['Remove', 'Its file is deleted here. You can install it again at any time.'],
  },
} as const

function Change({ to, addon, done }: Props & { to: 'on' | 'off' | 'remove' }) {
  const { id, kind } = addon
  const form = useForm(changeForm, trpc.addons.change.mutationOptions(), { values: { data: false, confirm: '', password: '' }, input: (values) => ({ ...values, id, to }), done })
  const asks = kind === 'plugin' && to !== 'on'
  const consequences = useQuery(trpc.addons.consequences.queryOptions({ id }, { enabled: asks }))
  const [button, text] = words[kind][to]

  return (
    <Form form={form}>
      <p>{text}</p>
      {asks && (
        <Load query={consequences}>
          {({ activities, backup }) => (
            <>
              {activities > 0 && (
                <Alert tone="warning">
                  {activities === 1
                    ? '1 activity in a course cannot be opened without this plugin. It keeps its place there.'
                    : `${activities} activities in courses cannot be opened without this plugin. They keep their place there.`}
                </Alert>
              )}
              {to === 'remove' && (
                <fieldset className="space-y-4 rounded-md border border-line p-4">
                  <legend className="px-1 font-semibold">Delete its data too?</legend>
                  <p>Then its activities go to "Deleted items" of their courses, and everything people did in them is deleted. This cannot be undone.</p>
                  <p>
                    {backup ? (
                      <>
                        The last backup of the whole site was made on <Time value={backup} />.
                      </>
                    ) : (
                      <strong>There is no backup of the whole site.</strong>
                    )}
                  </p>
                  <Checkbox label="Yes, delete its data for good" {...form.field('data')} />
                  {form.values.data && <Input label={`Type ${id} here`} required autoComplete="off" className="max-w-xs" {...form.field('confirm')} />}
                </fieldset>
              )}
            </>
          )}
        </Load>
      )}
      <Password form={form} />
      <div className="flex flex-wrap gap-3">
        <Submit variant={to === 'remove' ? 'danger' : 'primary'}>{button}</Submit>
        <Cancel />
      </div>
    </Form>
  )
}
