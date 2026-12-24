import { Component, type ReactNode } from 'react'
import { Problem } from './problem.tsx'

/** Shows the error page in place of a page that broke. */
export class Crash extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown }

  static getDerivedStateFromError = (error: unknown) => ({ error: error ?? new Error('unknown') })

  override componentDidCatch(error: unknown) {
    // After an update of the program the files of the page before are gone. Loading everything again gets the new ones.
    if (!/dynamically imported module|importing a module script failed|unable to preload/i.test(String(error))) return
    const key = 'noodle.reloaded'
    try {
      if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 10_000) return
      sessionStorage.setItem(key, String(Date.now()))
      location.reload()
    } catch {
      // The browser blocks storage. Without it this could go on for ever, so the error page stays.
    }
  }

  override render() {
    return this.state.error ? <Problem failure={{ status: 500, message: '', fields: {} }} /> : this.props.children
  }
}
