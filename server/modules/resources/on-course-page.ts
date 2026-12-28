import type { Activity, Course } from '../../core/activities.ts'
import type { PersonContext } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { contents } from '../../core/outline.ts'
import { canMark } from '../../rights/index.ts'
import { filesIn } from './file.ts'
import { filesInside, foldersIn, viewOf } from './folder.ts'

/** What stands on the course page itself: text areas, folders that show their files there, and the facts of a file. One answer for all of them. */
export async function onCoursePage(ctx: PersonContext, course: Course) {
  const staff = await canMark(ctx, course)
  const listed = (await contents(ctx, course)).flatMap((section) => section.activities.flatMap((activity) => [activity, ...(activity.subsection?.activities ?? [])]))
  const open = listed.filter((activity) => staff || activity.state === 'open' || activity.state === 'closed')
  const of = (type: string): Activity[] => open.filter((activity) => activity.type === type)
  const ids = (activities: Activity[]) => activities.map((activity) => activity.id)

  const folders = (await foldersIn(ctx, ids(of('folder')))).filter((folder) => folder.inline)
  const [inside, recordings, own] = await Promise.all([
    filesInside(
      ctx,
      folders.map((folder) => folder.activity_id),
    ),
    files.of(ctx, 'activity', ids(of('label')), 'media'),
    filesIn(ctx, ids(of('file'))),
  ])
  return {
    labels: of('label').map(({ id, title, intro }) => ({ id, title, text: intro, media: recordings.filter((file) => file.attachable_id === id).map(files.view) })),
    folders: folders.map(({ activity_id: id, show_expanded, show_download }) => ({
      id,
      title: open.find((activity) => activity.id === id)?.title ?? '',
      showExpanded: show_expanded,
      showDownload: show_download,
      files: inside.filter((file) => file.attachable_id === id).map(viewOf),
    })),
    facts: [...own].flatMap(([id, { facts }]) => (facts ? [{ id, ...facts }] : [])),
  }
}
