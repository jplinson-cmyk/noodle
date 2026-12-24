import { usePerson, useSite } from '../../app/start.ts'
import { Block, PageHeader, TextLink } from '../../ui/index.ts'

/** Links to every page where a person changes something about themselves. */
export default function Preferences() {
  const { id, isAdmin } = usePerson()
  const { colourModes } = useSite()
  const account: [label: string, address: string][] = [
    ['Edit profile', '/settings/profile'],
    ['Change password', '/settings/security'],
    ['Two-step sign-in', '/account/two-step'],
    ['More details', '/account/details'],
    ['Browser sessions', '/user/sessions'],
    ['Forum preferences', '/preferences/forum'],
    ['Calendar preferences', '/user/preferences/calendar'],
    ['Message preferences', '/preferences/messaging'],
    ['Notification preferences', '/preferences/notifications'],
  ]
  if (colourModes) account.push(['Light or dark', '/settings/appearance'])
  const groups: Record<string, [label: string, address: string][]> = {
    'User account': account,
    'Privacy and policies': [
      ['Your data', '/account/data'],
      ['Site policies', '/policies'],
    ],
    Badges: [['Manage badges', '/badges/mine']],
    ...(isAdmin && { Roles: [["This user's role assignments", `/admin/users/${id}`]] }),
  }
  return (
    <>
      <PageHeader title="Preferences" />
      <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-3">
        {Object.entries(groups).map(([title, links]) => (
          <Block key={title} title={title}>
            <ul className="flex flex-col gap-2">
              {links.map(([label, address]) => (
                <li key={address}>
                  <TextLink to={address}>{label}</TextLink>
                </li>
              ))}
            </ul>
          </Block>
        ))}
      </div>
    </>
  )
}
