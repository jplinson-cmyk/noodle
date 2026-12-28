import { useMutation, useQuery } from '@tanstack/react-query'
import { Fragment, useEffect, useState } from 'react'
import { api, trpc } from '../../app/api.ts'
import { failure } from '../../app/failure.ts'
import { Load, PageHeader, Switch, Table, toast } from '../../ui/index.ts'

const channels = { web: 'Web', mail: 'Email' } as const

export default function NotificationPreferences() {
  return (
    <Load query={useQuery(trpc.messages.notices.choices.queryOptions())} whole>
      {({ disabled, email, groups }) => (
        <>
          <PageHeader title="Notification preferences" breadcrumbs={[{ label: 'Preferences', to: '/user/preferences' }, { label: 'Notification preferences' }]} />
          <div className="mb-6 space-y-4">
            <Choice
              label="Disable notifications"
              description="Stops every kind listed here. Mail about your account, such as a password link, still comes."
              value={disabled}
              save={(on) => api.messages.notices.disable.mutate({ on })}
            />
            <Choice
              label="Allow email"
              description="When this is off, nothing in the Email column is sent."
              value={email}
              save={(on) => api.messages.notices.allowEmail.mutate({ on })}
            />
          </div>
          <Table
            label="Notification preferences"
            head={
              <>
                <th scope="col">Tell me about</th>
                <th scope="col">Web</th>
                <th scope="col">Email</th>
              </>
            }
          >
            {groups.map((group) => (
              <Fragment key={group.name}>
                <tr>
                  <th scope="colgroup" colSpan={3} className="bg-sunk text-start font-bold">
                    {group.name}
                  </th>
                </tr>
                {group.types.map((type) => (
                  <tr key={type.key}>
                    <th scope="row" className="text-start font-normal">
                      {type.label}
                    </th>
                    {(['web', 'mail'] as const).map((channel) => (
                      <td key={channel}>
                        {type[channel] === null ? (
                          <span className="text-muted">
                            &ndash;<span className="sr-only">Not available</span>
                          </span>
                        ) : (
                          <Choice
                            label={`${channels[channel]}: ${type.label}`}
                            hideLabel
                            value={type[channel]}
                            disabled={disabled || (channel === 'mail' && !email)}
                            save={(on) => api.messages.notices.choose.mutate({ key: type.key, channel, on })}
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </Fragment>
            ))}
          </Table>
        </>
      )}
    </Load>
  )
}

/** Saves at once. It shows the new choice while that is on its way, and the old one again when it did not work. */
function Choice({
  value,
  save,
  ...rest
}: {
  label: string
  description?: string
  hideLabel?: boolean
  disabled?: boolean
  value: boolean
  save: (on: boolean) => Promise<unknown>
}) {
  const [shown, setShown] = useState(value)
  useEffect(() => setShown(value), [value])
  const { mutate } = useMutation({
    mutationFn: save,
    onSuccess: () => toast('Changes saved', 'success'),
    onError: (error) => {
      setShown(value)
      toast(failure(error).message, 'danger')
    },
  })
  return (
    <Switch
      {...rest}
      value={shown}
      onChange={(on) => {
        setShown(on)
        mutate(on)
      }}
    />
  )
}
