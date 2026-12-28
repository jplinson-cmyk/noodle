import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../../app/api.ts'
import { ActivityIcon, Block, Icon, Load, TextLink } from '../../../ui/index.ts'

export default function Recent() {
  return (
    <Block title="Recently accessed items">
      <Load
        query={useQuery(trpc.home.recent.queryOptions())}
        empty={
          <div className="flex flex-col items-center gap-3 py-4 text-center text-muted">
            <Icon name="clock" className="size-10" />
            <p>No recent items</p>
          </div>
        }
      >
        {(items) => (
          <div className="@container">
            <ul className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
              {items.map(({ id, title, course, icon, category }) => (
                <li key={id} className="relative flex items-center gap-3 rounded-md border border-line bg-surface p-3 focus-within:border-accent hover:bg-sunk">
                  <ActivityIcon icon={icon} category={category} size={40} />
                  <div className="min-w-0">
                    <TextLink to={`/activities/${id}`} className="line-clamp-2 font-medium wrap-anywhere after:absolute after:inset-0 after:rounded-md">
                      {title}
                    </TextLink>
                    <p className="truncate text-sm text-muted">{course}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Load>
    </Block>
  )
}
