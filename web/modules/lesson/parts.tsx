import type { ReactNode } from 'react'

export const count = (number: number, one: string, more = `${one}s`): string => `${number} ${number === 1 ? one : more}`

/** Names with their values beside each other. */
export const Facts = ({ facts, className = 'text-xl/6 font-bold' }: { facts: Record<string, ReactNode>; className?: string }) => (
  <dl className="flex flex-wrap gap-x-10 gap-y-3">
    {Object.entries(facts).map(([name, value]) => (
      <div key={name}>
        <dt className="text-sm text-muted">{name}</dt>
        <dd className={className}>{value}</dd>
      </div>
    ))}
  </dl>
)
