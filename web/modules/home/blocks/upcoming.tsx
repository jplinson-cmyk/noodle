import { useQuery } from '@tanstack/react-query'
import { forInput } from '../../../../shared/time.ts'
import { trpc } from '../../../app/api.ts'
import { useClock } from '../../../app/start.ts'
import { Block, Icon, Load, TextLink, Time } from '../../../ui/index.ts'
import { dayAndMonth, weekday } from '../dates.ts'

export default function Upcoming() {
  const { zone } = useClock()
  return (
    <Block title="Upcoming events">
      <Load query={useQuery(trpc.home.upcoming.queryOptions())} empty={<p className="text-muted">There are no upcoming events</p>}>
        {(entries) => (
          <ul className="flex flex-col gap-3 text-sm">
            {entries.map(({ key, icon, title, label, url, at }) => {
              const day = forInput(at, zone).slice(0, 10)
              return (
                <li key={key} className="flex gap-2">
                  <Icon name={icon} size={20} className="mt-0.5 text-muted" />
                  <div className="min-w-0">
                    <TextLink to={url ?? `/calendar?view=day&day=${day}`} className="wrap-anywhere">
                      {title}
                    </TextLink>
                    <p className="text-muted">
                      {label} {weekday(day)}, {dayAndMonth(day)}, <Time value={at} only="clock" />
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Load>
      <p className="mt-3 text-sm">
        <TextLink to="/calendar?view=upcoming">Go to calendar</TextLink>
      </p>
    </Block>
  )
}
