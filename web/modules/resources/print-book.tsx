import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { useNumber } from '../../app/address.ts'
import { trpc } from '../../app/api.ts'
import { cx, Load, Markdown, PrintPage } from '../../ui/index.ts'
import { numberOf } from './book.tsx'

/** The whole book on one plain page, or one chapter with its subchapters (?chapter=12). */
export default function PrintBook() {
  const activityId = useNumber('activity')
  const asked = useSearchParams()[0].get('chapter')
  const book = useQuery(trpc.resources.printBook.queryOptions({ activityId, chapterId: asked === null ? null : Number(asked) || 0 }))
  return (
    <Load query={book} whole>
      {({ course, title, intro, numbering, custom_titles, chapters }) => (
        <PrintPage title={title} back={`/activities/${activityId}${asked === null ? '' : `?chapter=${asked}`}`}>
          <div className="space-y-8">
            <header>
              <p className="text-muted">{course}</p>
              <h1 className="text-3xl font-bold wrap-anywhere">{title}</h1>
            </header>
            {asked === null && (
              <>
                {intro && <Markdown text={intro} />}
                <nav aria-label="Table of contents">
                  <h2 className="mb-2 text-xl font-bold">Table of contents</h2>
                  <ul className="space-y-1">
                    {chapters.map((chapter) => (
                      <li key={chapter.id} className={cx(chapter.is_subchapter && 'ps-5')}>
                        <a href={`#chapter-${chapter.id}`} className="wrap-anywhere hover:underline">
                          {numberOf(numbering, chapter)}
                          {chapter.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              </>
            )}
            {chapters.map((chapter) => (
              <section key={chapter.id} id={`chapter-${chapter.id}`} className="space-y-4">
                {!custom_titles && (
                  <h2 className="break-after-avoid text-2xl font-bold wrap-anywhere">
                    {numberOf(numbering, chapter)}
                    {chapter.title}
                  </h2>
                )}
                <Markdown text={chapter.body} />
              </section>
            ))}
          </div>
        </PrintPage>
      )}
    </Load>
  )
}
