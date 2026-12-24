import type { SVGProps } from 'react'
import { type IconName, icons } from './icons.ts'

export type { IconName }

/** size: 24 is an outline, 20 and 16 are small and filled. Decoration: always print the word beside it or give the button an aria-label. */
export function Icon({ name, size = 24, ...rest }: { name: IconName | (string & {}); size?: 16 | 20 | 24 } & Omit<SVGProps<SVGSVGElement>, 'name' | 'ref'>) {
  const [Outline, Mini] = icons[name as IconName] ?? icons['puzzle-piece']
  const Picture = size === 24 ? Outline : Mini
  return <Picture aria-hidden="true" width={size} height={size} {...rest} className={`shrink-0 ${rest.className ?? ''}`} />
}
