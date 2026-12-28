import { lazy, Suspense } from 'react'

const Markdown = lazy(async () => ({ default: (await import('../ui/markdown.tsx')).Markdown }))

/** What an administrator wrote for the frame. Few sites have such a text, so what turns it into HTML is not part of the first download. */
export const SiteText = (props: { text: string; className?: string }) => (
  <Suspense>
    <Markdown {...props} />
  </Suspense>
)
