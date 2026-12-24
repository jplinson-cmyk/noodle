import { randomInt } from 'node:crypto'
import { round } from '../../../shared/grades.ts'
import { isNumeric, type Key, numberText, type Wildcard } from './key.ts'
import { Mistake } from './mistake.ts'

/** Works out formulas such as "{a} * sqrt({b}) + 2" for calculated questions, without ever running them as code. */

const functions: Record<string, [count: number, work: (...given: number[]) => number]> = {
  abs: [1, Math.abs],
  ceil: [1, Math.ceil],
  floor: [1, Math.floor],
  sqrt: [1, Math.sqrt],
  exp: [1, Math.exp],
  log: [1, Math.log],
  log10: [1, Math.log10],
  sin: [1, Math.sin],
  cos: [1, Math.cos],
  tan: [1, Math.tan],
  asin: [1, Math.asin],
  acos: [1, Math.acos],
  atan: [1, Math.atan],
  deg2rad: [1, (degrees) => (degrees / 180) * Math.PI],
  rad2deg: [1, (angle) => (angle / Math.PI) * 180],
  pow: [2, (base, power) => base ** power],
  min: [2, Math.min],
  max: [2, Math.max],
  round: [2, (value, places) => round(value, Math.trunc(places))],
  pi: [0, () => Math.PI],
}

export type Values = Record<string, number>

/** Throws a Mistake when the formula cannot be read or has no finite result. */
export function evaluate(formula: string, values: Values = {}): number {
  const tokens = [...formula.matchAll(/\s*(\{[a-z][a-z0-9_]*\}|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|\*\*|[a-z][a-z0-9]*|[-+*/%^(),]|\S)/giu)].map((found) => found[1] as string)
  let at = 0
  const peek = (): string | undefined => tokens[at]
  const next = (): string | undefined => tokens[at++]
  const expect = (token: string) => {
    if (next() !== token) throw new Mistake(`This formula is missing “${token}”.`)
  }

  const sum = (): number => {
    let left = product()
    while (peek() === '+' || peek() === '-') left = next() === '+' ? left + product() : left - product()
    return left
  }
  const product = (): number => {
    let left = signed()
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const sign = next()
      const right = signed()
      if (right === 0 && sign !== '*') throw new Mistake('This formula divides by zero.')
      left = sign === '*' ? left * right : sign === '/' ? left / right : left % right
    }
    return left
  }
  const signed = (): number => {
    if (peek() !== '-' && peek() !== '+') return power()
    return next() === '-' ? -signed() : signed()
  }
  const power = (): number => {
    const base = value()
    if (peek() !== '**' && peek() !== '^') return base
    next()
    return base ** signed()
  }
  const value = (): number => {
    const token = next()
    if (token === '(') {
      const inside = sum()
      expect(')')
      return inside
    }
    if (token !== undefined && isNumeric(token)) return Number(token)
    const name = token?.startsWith('{') ? token.slice(1, -1) : ''
    if (Object.hasOwn(values, name)) return values[name] as number
    return call((token ?? '').toLowerCase())
  }
  const call = (name: string): number => {
    if (!Object.hasOwn(functions, name)) throw new Mistake(name === '' ? 'This formula is not finished.' : `This formula contains something unknown: ${name}`)
    const [count, work] = functions[name] as [number, (...given: number[]) => number]
    expect('(')
    const given: number[] = []
    for (let i = 0; i < count; i++) {
      if (i > 0) expect(',')
      given.push(sum())
    }
    expect(')')
    return work(...given)
  }

  const result = sum()
  if (peek() !== undefined || !Number.isFinite(result)) throw new Mistake('This formula cannot be worked out.')
  return result
}

/** The lowest and highest whole number of steps between the limits. Lowest above highest: nothing can be drawn. */
export function steps({ min, max, decimals }: Wildcard): [lowest: number, highest: number] {
  const scale = 10 ** decimals
  // Rounded first, because 1.1 * 100 is slightly more than 110 for a computer.
  return [Math.ceil(round(min * scale, 4)), Math.floor(round(max * scale, 4))]
}

/** The numerical key for these numbers. The numbers stay in it, so that a corrected formula can be applied later. */
export function keyFor({ wildcards: _, ...key }: Key, values: Values): Key {
  return { ...key, values, answers: (key.answers ?? []).map((answer) => ({ ...answer, value: round(evaluate(String(answer.value), values), key.decimals ?? 2) })) }
}

/** Picks numbers and turns the question into a numerical one. */
export function draw(prompt: string, key: Key): { prompt: string; key: Key } {
  for (let tries = 1; ; tries++) {
    const values = Object.fromEntries(
      (key.wildcards ?? []).map((wildcard) => {
        const [lowest, highest] = steps(wildcard)
        return [wildcard.name, (lowest + pick(highest - lowest + 1)) / 10 ** wildcard.decimals]
      }),
    )
    try {
      return { key: keyFor(key, values), prompt: prompt.replace(/\{([a-z][a-z0-9_]*)\}/gi, (all, name) => (Object.hasOwn(values, name) ? numberText(values[name]) : all)) }
    } catch (error) {
      // Some numbers may divide by zero, so try others.
      if (tries === 50 || !(error instanceof Mistake)) throw error
    }
  }
}

/** randomInt() stops at 2^48, and 1e9 with 4 decimals goes past that. */
const pick = (count: number): number => (count < 2 ** 48 ? randomInt(count) : Math.floor(Math.random() * count))
