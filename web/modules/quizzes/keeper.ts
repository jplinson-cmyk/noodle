import type { Question, Response } from '../../../shared/questions.ts'
import { failure } from '../../app/failure.ts'

/** What came of an answer that the site would not take. elsewhere: another window was faster. over: it can no longer change. wrong: it cannot be read. */
export type Refusal = { why: 'elsewhere' | 'over' | 'wrong'; message: string }

/** An answer that changed in this window. */
export type Kept = {
  /** For the list of answers that did not arrive. */
  name: string
  words: string
  response: Response | null
  /** Stands for the saved answer this one was made from. */
  stamp: string
  /** It went out and nobody knows whether it arrived. It goes again as it was before anything newer does, or the site takes the newer one for that of another window. */
  sent?: Response | null
  unsaved: boolean
  /** Somebody may still be typing until this moment. */
  due: number
  refused: Refusal | null
}

/** Gives the stamp of what is saved then. */
export type Save = (answerId: number, response: Response | null, stamp: string) => Promise<string>

const retryAfter = 5000

/**
 * Brings the answers of one attempt to the site and loses none: one request at a time, again and again while the site does not
 * answer, and with a copy in this browser of everything that has not arrived.
 */
export class Keeper {
  /** The site did not answer the last time. */
  stuck = false
  #answers = new Map<number, Kept>()
  #save: Save
  #shelf: Storage | null
  #name: string
  #sending: Promise<void> | null = null
  #timer: ReturnType<typeof setTimeout> | undefined
  #listeners = new Set<() => void>()
  #version = 0

  constructor(attemptId: number, save: Save, shelf: Storage | null) {
    this.#save = save
    this.#shelf = shelf
    this.#name = `noodle.attempt.${attemptId}.`
    for (const key of Object.keys(shelf ?? {}).filter((key) => key.startsWith(this.#name))) {
      const kept = JSON.parse(shelf?.getItem(key) ?? 'null') as Kept
      this.#answers.set(Number(key.slice(this.#name.length)), { ...kept, unsaved: true, due: 0, refused: null })
    }
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
  version = () => this.#version

  get unsaved(): [number, Kept][] {
    return [...this.#answers].filter(([, kept]) => kept.unsaved)
  }

  /** What was typed here, for as long as nobody else changed the saved answer since. */
  now({ id, stamp }: { id: number; stamp: string }): Kept | null {
    const kept = this.#answers.get(id)
    return kept && (kept.unsaved || kept.stamp === stamp) ? kept : null
  }

  /** wait: milliseconds, for what is typed letter by letter. */
  change(answer: { id: number; number: string; stamp: string; question: Question }, response: Response | null, wait = 0): void {
    const before = this.now(answer)
    this.#answers.set(answer.id, {
      name: `Question ${answer.number}`,
      words: inWords(answer.question, response),
      response,
      stamp: before?.stamp ?? answer.stamp,
      sent: before?.sent,
      unsaved: true,
      due: Date.now() + wait,
      refused: before?.refused?.why === 'elsewhere' ? before.refused : null,
    })
    this.#changed(answer.id)
    this.#plan()
  }

  /** Sends everything now. True when the site has it all. */
  async flush(): Promise<boolean> {
    for (const [, kept] of this.unsaved) kept.due = 0
    do await this.#start()
    while (!this.stuck && this.#next())
    return this.unsaved.length === 0
  }

  /** Sends everything, and gives the stamp under which the answer that is shown is saved then. Null: it did not arrive. */
  async settle(answer: { id: number; stamp: string }): Promise<string | null> {
    const mine = this.now(answer) !== null
    await this.flush()
    const kept = this.#answers.get(answer.id)
    if (kept?.unsaved) return null
    return mine && kept ? kept.stamp : answer.stamp
  }

  /** The page is there again, so what was refused as too late gets another chance: the end may have moved. */
  async again(): Promise<void> {
    for (const [, kept] of this.unsaved) if (kept.refused?.why === 'over') kept.refused = null
    await this.flush()
  }

  /** Puts this answer over that of the other window. stamp: of that one. */
  insist(id: number, stamp: string): void {
    const kept = this.#answers.get(id)
    if (!kept) return
    this.#answers.set(id, { ...kept, stamp, refused: null, due: 0 })
    this.#changed(id)
    this.#plan()
  }

  forget(id: number): void {
    this.#answers.delete(id)
    this.#changed(id)
  }

  #next(): [number, Kept] | undefined {
    return this.unsaved.find(([, kept]) => !kept.refused && kept.due <= Date.now())
  }

  /** Wakes up when the next answer is due. */
  #plan(least = 0): void {
    clearTimeout(this.#timer)
    const waiting = this.unsaved.filter(([, kept]) => !kept.refused).map(([, kept]) => kept.due - Date.now())
    if (waiting.length === 0) return
    this.#timer = setTimeout(() => void this.#start(), Math.max(least, Math.min(...waiting)))
  }

  /** One at a time, so that no answer overtakes another. */
  #start(): Promise<void> {
    this.#sending ??= this.#sendAll().finally(() => {
      this.#sending = null
    })
    return this.#sending
  }

  async #sendAll(): Promise<void> {
    for (let next = this.#next(); next; next = this.#next()) if (!(await this.#send(...next))) return this.#plan(retryAfter)
    this.#plan()
  }

  /** False when the site did not answer. */
  async #send(id: number, { response: newest, sent: before, stamp }: Kept): Promise<boolean> {
    const sent = before === undefined ? newest : before
    const put = (change: Partial<Kept>) => {
      // It may have changed while the request was on its way.
      const now = this.#answers.get(id)
      if (now) this.#answers.set(id, { ...now, ...change })
      this.#changed(id)
    }
    const isNewest = () => this.#answers.get(id)?.response === sent

    put({ sent })
    try {
      const saved = await this.#save(id, sent, stamp)
      this.stuck = false
      put({ stamp: saved, sent: undefined, unsaved: !isNewest() })
    } catch (error) {
      const { status, message, fields } = failure(error)
      this.stuck = status === 0 || status === 401 || status === 429 || status >= 500
      if (this.stuck) {
        this.#tell()
        return false
      }
      const why = status === 409 ? 'elsewhere' : status === 400 ? 'wrong' : 'over'
      // An older one that cannot be read says nothing about the one that came after it.
      put({ sent: undefined, refused: why === 'wrong' && !isNewest() ? null : { why, message: Object.values(fields)[0] ?? message } })
    }
    return true
  }

  #changed(id: number): void {
    const kept = this.#answers.get(id)
    try {
      if (kept?.unsaved) this.#shelf?.setItem(this.#name + id, JSON.stringify({ name: kept.name, words: kept.words, response: kept.response, stamp: kept.stamp, sent: kept.sent }))
      else this.#shelf?.removeItem(this.#name + id)
    } catch {
      // The browser has no room or keeps nothing. This window still has it.
    }
    this.#tell()
  }

  #tell(): void {
    this.#version++
    for (const listener of this.#listeners) listener()
  }
}

/** An answer as plain text, so that somebody can read or copy what did not arrive. */
export function inWords({ options = [], items = [], stems = [], gaps = [] }: Question, response: Response | null): string {
  if (!response) return ''
  const { selected = [], order = [], pairs = {}, gaps: filled = {}, text = '', unit = '' } = response
  const nameOf = (list: { id: string; text: string }[] | undefined, id: string) => list?.find((one) => one.id === id)?.text ?? id
  return [
    text,
    unit,
    ...selected.map((id) => nameOf(options, id)),
    ...order.map((id) => nameOf(items, id)),
    ...Object.entries(pairs)
      .filter(([, option]) => option)
      .map(([stem, option]) => `${nameOf(stems, stem)}: ${nameOf(options, option)}`),
    ...Object.entries(filled)
      .filter(([, value]) => value.length > 0)
      .map(
        ([id, value]) =>
          `${id}: ${[value]
            .flat()
            .map((one) => nameOf(gaps.find((gap) => gap.id === id)?.options, one))
            .join(' + ')}`,
      ),
  ]
    .filter(Boolean)
    .join(', ')
}
