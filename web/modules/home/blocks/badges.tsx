import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../../app/api.ts'
import { Block, Icon, Load, TextLink } from '../../../ui/index.ts'

export default function Badges() {
  return (
    <Block title="Latest badges">
      <Load query={useQuery(trpc.home.badges.queryOptions())} empty={<p className="text-muted">You have no badges yet</p>}>
        {(badges) => (
          <ul className="grid grid-cols-3 gap-3">
            {badges.map(({ hash, name, image }) => (
              <li key={hash}>
                <TextLink to={`/badges/${hash}`} className="flex flex-col items-center gap-1 text-center text-sm">
                  {image ? (
                    <img src={image} alt="" className="size-14 shrink-0 object-contain" />
                  ) : (
                    <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent-soft">
                      <Icon name="trophy" className="size-7" />
                    </span>
                  )}
                  <span className="wrap-anywhere">{name}</span>
                </TextLink>
              </li>
            ))}
          </ul>
        )}
      </Load>
      <p className="mt-3 text-sm">
        <TextLink to="/badges/mine">My badges</TextLink>
      </p>
    </Block>
  )
}
