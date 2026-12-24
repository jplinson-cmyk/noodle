import { useSyncExternalStore } from 'react'

export type Appearance = 'light' | 'dark' | 'system'
/** Names of colours without "--color-": { accent: '#0f6cbf' }. choices are those in web/styles/theme.css: { topbar: 'accent' }. */
export type Theme = { light: Record<string, string>; dark: Record<string, string>; choices: Record<string, string> }

// web/public/colour-mode.js reads the same key before the first paint.
const key = 'noodle.appearance'
const device = matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
let choice: Appearance = 'light'
try {
  const saved = localStorage.getItem(key)
  if (saved === 'dark' || saved === 'system') choice = saved
} catch {
  // The browser blocks storage: light.
}
let allowed = true

function paint() {
  document.documentElement.classList.toggle('dark', allowed && (choice === 'dark' || (choice === 'system' && device.matches)))
  for (const listener of listeners) listener()
}
device.addEventListener('change', paint)

export function setAppearance(next: Appearance) {
  choice = next
  try {
    localStorage.setItem(key, next)
  } catch {
    // The choice lasts for this page only.
  }
  paint()
}

/** Light, dark or that of the device. Remembered on this device only. */
export const useAppearance = (): Appearance =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => choice,
  )

const hex = /^#[0-9a-f]{6}$/i
const isColour = (value: unknown): value is string => typeof value === 'string' && hex.test(value)
const named = (colours: Record<string, string>) =>
  Object.entries(colours)
    .filter(([name, colour]) => /^[a-z-]+$/.test(name) && isColour(colour))
    .map(([name, colour]) => `--color-${name}:${colour};`)
    .join('')

const sheet = new CSSStyleSheet()
let worn: string[] = []

/** The look an administrator chose. Written with the style sheet API, which the Content-Security-Policy allows, and only from plain colours. */
export function wear({ colourModes, brand, theme }: { colourModes: boolean; brand: string | null; theme: Theme | null }) {
  allowed = colourModes
  let css = ''
  if (theme) css += `:root{${named(theme.light)}}.dark{${named(theme.dark)}}`
  if (isColour(brand)) {
    const mix = (other: string, share: number) => `color-mix(in srgb,${brand},${other} ${share}%)`
    css +=
      `:root,.dark{--color-accent:${brand};--color-accent-hover:${mix('black', 20)};--color-accent-active:${mix('black', 40)}}` +
      `:root{--color-accent-content:${brand};--color-link-hover:${mix('black', 20)};--color-accent-soft:${mix('white', 90)}}` +
      `.dark{--color-accent-content:${mix('white', 50)};--color-link-hover:${mix('white', 65)};--color-accent-soft:${mix('black', 60)}}`
  }
  sheet.replaceSync(css)
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets.push(sheet)

  const root = document.documentElement
  for (const name of worn) delete root.dataset[name]
  worn = Object.keys(theme?.choices ?? {})
  for (const name of worn) root.dataset[name] = theme?.choices[name]
  paint()
}
