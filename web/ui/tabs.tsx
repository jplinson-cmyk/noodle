import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { cx } from './cx.ts'
import { Icon } from './icon.tsx'
import { Menu, MenuItem } from './menu.tsx'

export type Tab = {
  label: string
  /** A path is a page of this program, anything else another site. */
  url: string
  newTab?: boolean
  /** Always sits in More. */
  more?: boolean
  /** Without it, the tab whose address the page starts with is the current one. Said for one, it counts for all, so there can be none. */
  current?: boolean
  /** Other addresses that belong to it: ["/courses/4/groupings"]. The menus of the server send it. */
  also?: string[]
}

const covers = (path: string, url: string) => path === url || path.startsWith(`${url}/`)

/** The current tab: what the caller says, or the longest address that the page starts with. */
export function currentTab(tabs: Tab[], path: string): Tab | undefined {
  if (tabs.some((tab) => tab.current !== undefined)) return tabs.find((tab) => tab.current)
  const fits = tabs.flatMap((tab) => [tab.url, ...(tab.also ?? [])].filter((url) => covers(path, url.split(/[?#]/)[0] ?? '')).map((url) => ({ tab, length: url.length })))
  return fits.sort((a, b) => b.length - a.length)[0]?.tab
}

/** The row of links under a page title. What does not fit moves into More. */
export function Tabs({
  items,
  label = 'Sections of this page',
  max = 5,
  bare,
  className,
}: {
  items: Tab[]
  label?: string
  max?: number /** Without the line under it. */
  bare?: boolean
  className?: string
}) {
  const { pathname } = useLocation()
  const row = items.filter((item) => !item.more).slice(0, max)
  const rest = items.filter((item) => !row.includes(item))
  const [shown, setShown] = useState(row.length)
  const list = useRef<HTMLUListElement>(null)
  const names = items.map((item) => item.label).join('\n')

  // The names decide how wide the row is
  useLayoutEffect(() => {
    const ul = list.current
    if (!ul) return
    const fit = () => {
      const tabs = [...ul.querySelectorAll<HTMLElement>(':scope > [data-tab]')]
      const more = ul.querySelector<HTMLElement>(':scope > [data-more]')
      if (!more) return
      let count = tabs.length
      for (const tab of tabs) tab.hidden = false
      more.hidden = rest.length === 0
      while (count > 0 && ul.scrollWidth > ul.clientWidth) {
        more.hidden = false
        const tab = tabs[--count]
        if (tab) tab.hidden = true
      }
      setShown(count)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(ul)
    // The first visit measures before the font has arrived, and the links then grow.
    let gone = false
    document.fonts.ready.then(() => gone || fit())
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [names, row.length, rest.length])

  const current = currentTab(items, pathname)
  const tucked = [...row.slice(shown), ...rest]
  const link = (item: Tab) => {
    const more = { className: 'pill', 'aria-current': item === current ? ('page' as const) : undefined, ...(item.newTab ? { target: '_blank', rel: 'noopener' } : {}) }
    return item.url.startsWith('/') ? (
      <Link to={item.url} {...more}>
        {item.label}
      </Link>
    ) : (
      <a href={item.url} {...more}>
        {item.label}
      </a>
    )
  }

  return (
    <nav aria-label={label} className={cx('min-w-0', !bare && 'mb-4 border-b border-line pb-2', className)}>
      <ul ref={list} className="-m-1 flex gap-1 overflow-x-auto p-1">
        {row.map((item, i) => (
          <li key={item.url + item.label} data-tab hidden={i >= shown} className="shrink-0">
            {link(item)}
          </li>
        ))}
        <li data-more hidden={tucked.length === 0} className="shrink-0">
          <Menu
            trigger={
              <button type="button" className={cx('pill', current && tucked.includes(current) && 'is-current')}>
                More
                <Icon name="chevron-down" size={16} />
              </button>
            }
          >
            {tucked.map((item) => (
              <MenuItem key={item.url + item.label} {...(item.url.startsWith('/') ? { to: item.url } : { href: item.url })} newTab={item.newTab} current={item === current}>
                {item.label}
              </MenuItem>
            ))}
          </Menu>
        </li>
      </ul>
    </nav>
  )
}
