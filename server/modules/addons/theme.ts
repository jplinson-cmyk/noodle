import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { contrast } from '../../../shared/settings-pages.ts'
import type { Start } from '../../../shared/start.ts'
import { config } from '../../config.ts'
import type { Context } from '../../core/context.ts'
import { settings } from '../../core/settings.ts'
import { BadAddon, isId, readManifest } from './package.ts'

/**
 * The looks an administrator can install: eight colours for light, eight for dark and seven choices, nothing else. What a choice
 * does stands in web/styles/theme.css. A theme is checked each time it is used.
 */
const colours = ['accent', 'link', 'paper', 'surface', 'sunk', 'ink', 'muted', 'line'] as const
type Colours = Record<(typeof colours)[number], string>

const choices = {
  topbar: ['plain', 'line', 'accent'],
  corners: ['square', 'small', 'round'],
  width: ['column', 'wide'],
  cards: ['line', 'shadow', 'flat'],
  heading: ['plain', 'band'],
  font: ['standard', 'system', 'serif', 'rounded'],
  login: ['split', 'centre'],
}

const modes = ['light', 'dark'] as const
export type Theme = { light: Colours; dark: Colours; choices: Record<string, string> }

const refuse = (why: string) => new BadAddon(`This theme cannot be used. ${why}`)

/** The same theme with nothing else in it. Throws a sentence about what is wrong. */
export function checkTheme(given: Record<string, unknown>): Theme {
  const part = (name: string) => (typeof given[name] === 'object' ? given[name] : null) as Record<string, unknown> | null
  const theme = { light: {}, dark: {}, choices: {} } as Theme

  for (const mode of modes) {
    for (const name of colours) {
      const colour = part(mode)?.[name]
      if (typeof colour !== 'string' || !/^#[0-9a-f]{6}$/.test(colour)) throw refuse(`Its colour "${name}" for ${mode} mode is missing, or not written like #1761a8.`)
      theme[mode][name] = colour
    }
  }
  for (const [name, options] of Object.entries(choices)) {
    const choice = part('choices')?.[name]
    if (typeof choice !== 'string' || !options.includes(choice)) throw refuse(`Its choice "${name}" must be one of these: ${options.join(', ')}.`)
    theme.choices[name] = choice
  }

  const names = (value: object) => Object.keys(value).length
  if (names(given) !== names(theme) || Object.entries(theme).some(([name, own]) => names(part(name) ?? {}) !== names(own))) {
    throw refuse('It holds something that is not a colour or a choice Noodle knows.')
  }
  for (const mode of modes) demandReadable(theme[mode], mode)
  return theme
}

/** The colour with a share of another in it, the same sum as color-mix(in srgb). */
function mix(colour: string, other: string, share: number): string {
  const parts = (text: string) => [1, 3, 5].map((at) => Number.parseInt(text.slice(at, at + 2), 16))
  const [from, to] = [parts(colour), parts(other)]
  return `#${from
    .map((part, i) =>
      Math.round(part + ((to[i] ?? 0) - part) * share)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** Every colour that web/styles/app.css names, worked out from the eight. */
export function shades({ accent, link, paper, surface, sunk, ink, muted, line }: Colours, mode: (typeof modes)[number]) {
  const isDark = mode === 'dark'
  const away = isDark ? '#ffffff' : '#000000'
  const strong = mix(sunk, away, 0.06)
  return {
    accent,
    'accent-hover': mix(accent, '#000000', 0.2),
    'accent-active': mix(accent, '#000000', 0.4),
    'accent-content': link,
    // From the paper, or a tinted page would swallow it.
    'accent-soft': isDark ? mix(accent, '#000000', 0.6) : mix(paper, accent, 0.12),
    'link-hover': mix(link, '#ffffff', 0.2),
    paper,
    surface,
    sunk,
    'sunk-strong': strong,
    press: mix(strong, away, 0.08),
    ink,
    subtle: mix(muted, ink, 0.5),
    muted,
    line,
    'line-strong': muted,
    'neutral-soft': strong,
    'neutral-ink': ink,
  }
}

/** Text can be read, or the theme is refused with the pair that fails. */
function demandReadable(own: Colours, mode: (typeof modes)[number]): void {
  // The red of error texts belongs to Noodle, white is the text on buttons.
  const all = { ...shades(own, mode), error: mode === 'dark' ? '#eaada6' : '#ca3120', white: '#ffffff' }
  type Name = keyof typeof all
  const plain: Name[] = ['paper', 'surface', 'sunk']
  const tinted: Name[] = [...plain, 'sunk-strong', 'accent-soft']
  const pairs: [text: Name, grounds: Name[]][] = [
    ['ink', [...tinted, 'press']],
    ['subtle', tinted],
    ['accent-content', tinted],
    // Also the edge of fields, which needs only 3.
    ['muted', mode === 'dark' ? tinted : plain],
    ['error', plain],
    ['white', ['accent', 'accent-hover', 'accent-active']],
  ]
  for (const [text, grounds] of pairs) {
    for (const ground of grounds) {
      const found = contrast(all[text], all[ground])
      if (found >= 4.5) continue
      const number = (Math.floor(found * 100) / 100).toFixed(2)
      const name = text === 'accent-content' ? 'link' : text
      throw refuse(`In ${mode} mode the text colour "${name}" is hard to read on "${ground}": its contrast is ${number} and must be at least 4.5.`)
    }
  }
}

/** The chosen theme, ready for the page. Null for the look of Noodle itself: also when its file is gone or wrong, because a page without its theme is better than no page. */
export async function currentTheme(ctx: Context): Promise<Start['site']['theme']> {
  const id = await settings.get(ctx, 'theme')
  if (!config.addons || typeof id !== 'string' || !isId(id)) return null
  try {
    const about = readManifest(await readFile(path.join(config.addonsFolder, id, 'noodle.json'), 'utf8'))
    if (about.kind !== 'theme') return null
    const { light, dark, choices } = checkTheme(about.theme)
    return { light: shades(light, 'light'), dark: shades(dark, 'dark'), choices }
  } catch {
    return null
  }
}
