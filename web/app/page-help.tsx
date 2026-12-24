import { Menu, MenuItem } from '../ui/menu.tsx'
import { logOut, useCurrentPerson, useSite } from './start.ts'

/** Support, policies and who is logged in: a button bottom right, and on a phone a footer at the end of the page. */
export function PageHelp() {
  const { supportEmail, hasPolicies } = useSite()
  const name = useCurrentPerson()?.name
  if (!supportEmail && !hasPolicies && !name) return null
  const who = `You are logged in as ${name}.`
  const link = 'py-1 text-accent-content underline'
  return (
    <>
      <div className="page-help">
        <Menu
          side="top"
          className="min-w-60"
          trigger={
            <button
              type="button"
              className="flex size-9 items-center justify-center rounded-full border border-line-strong bg-surface font-bold text-ink hover:bg-sunk-strong"
              aria-label="Help"
            >
              ?
            </button>
          }
        >
          {supportEmail && <MenuItem href={`mailto:${supportEmail}`}>Contact site support</MenuItem>}
          {hasPolicies && <MenuItem to="/policies">Policies</MenuItem>}
          {name && (
            <>
              <p className="px-4 py-1.5 text-sm text-muted">{who}</p>
              <MenuItem onSelect={logOut}>Log out</MenuItem>
            </>
          )}
        </Menu>
      </div>
      <footer className="mt-10 flex flex-col items-start gap-2 border-t border-line pt-4 text-sm text-muted md:hidden print:hidden">
        {supportEmail && (
          <a href={`mailto:${supportEmail}`} className={link}>
            Contact site support
          </a>
        )}
        {hasPolicies && (
          <a href="/policies" className={link}>
            Policies
          </a>
        )}
        {name && (
          <>
            <p>{who}</p>
            <button type="button" onClick={logOut} className={link}>
              Log out
            </button>
          </>
        )}
      </footer>
    </>
  )
}
