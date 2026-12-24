import { missing, refuse } from '../core/errors.ts'

/** 'no' is a 403, 'missing' a 404. Where the person can be told why, the answer is { no: 'why' }. */
export type Answer = 'yes' | 'no' | 'missing' | { no: string }

/** Stops here when the answer is not yes. */
export function allow(answer: Answer): void {
  if (answer === 'missing') missing()
  if (answer !== 'yes') refuse(answer === 'no' ? undefined : answer.no)
}

export const isYes = (answer: Answer): boolean => answer === 'yes'

/** Keeps what the person may have. Asks everything at once, so what the answers need is read in a few queries. */
export async function onlyAllowed<Item>(items: Item[], ask: (item: Item) => Promise<Answer>): Promise<Item[]> {
  const answers = await Promise.all(items.map(ask))
  return items.filter((_, index) => answers[index] === 'yes')
}

export const yesIf = (allowed: boolean): Answer => (allowed ? 'yes' : 'no')
/** For what a person must not know about. */
export const knownIf = (allowed: boolean): Answer => (allowed ? 'yes' : 'missing')
