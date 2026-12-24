import type { Selectable } from 'kysely'
import type { Context } from '../core/context.ts'
import type { DB } from '../db/types.ts'
import * as activity from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import * as badge from './badge.ts'
import * as bookChapter from './book-chapter.ts'
import * as course from './course.ts'
import { type CourseRow, findActivity, findCourse, me, type Row } from './facts.ts'
import * as glossaryEntry from './glossary-entry.ts'
import * as grade from './grade.ts'
import * as post from './post.ts'
import * as record from './record.ts'
import * as submission from './submission.ts'
import * as user from './user.ts'
import * as wikiPage from './wiki-page.ts'
import * as workshopSubmission from './workshop-submission.ts'

type FileRow = Row<'files', 'attachable_type' | 'attachable_id' | 'collection' | 'uploaded_by'>

type Hosts = 'badges' | 'book_chapters' | 'courses' | 'glossary_entries' | 'posts' | 'records' | 'submissions' | 'wiki_pages' | 'workshop_submissions'
type Owners = { [Table in Hosts]: Selectable<DB[Table]> }

/** Asks about what the file hangs on. Deleted things too: staff may still open the files of a removed post. */
async function on<Table extends Hosts>(ctx: Context, file: FileRow, table: Table, right: (ctx: Context, owner: Owners[Table]) => Promise<Answer>): Promise<Answer> {
  const owner = await ctx.db
    .selectFrom(table as 'posts')
    .selectAll()
    .where('id', '=', file.attachable_id)
    .executeTakeFirst()
  return owner ? right(ctx, owner as unknown as Owners[Table]) : 'missing'
}

export async function view(ctx: Context, file: FileRow): Promise<Answer> {
  switch (file.attachable_type) {
    case 'course':
      return on(ctx, file, 'courses', viewCover)
    case 'activity':
      return activity.within.view(ctx, file.attachable_id)
    case 'book_chapter':
      return on(ctx, file, 'book_chapters', bookChapter.view)
    case 'submission':
      return on(ctx, file, 'submissions', file.collection === 'feedback' ? viewFeedback : submission.view)
    case 'post':
      return on(ctx, file, 'posts', post.view)
    case 'wiki_page':
      return on(ctx, file, 'wiki_pages', wikiPage.view)
    case 'glossary_entry':
      return on(ctx, file, 'glossary_entries', glossaryEntry.view)
    case 'badge':
      return on(ctx, file, 'badges', badge.view)
    case 'record':
      return on(ctx, file, 'records', record.view)
    case 'workshop_submission':
      return on(ctx, file, 'workshop_submissions', workshopSubmission.view)
    case 'user':
      // A picture shows wherever the person's profile may be seen. Private files are for their owner alone, not even an admin.
      if (file.collection === 'avatar') return user.viewProfile(ctx, { id: file.attachable_id })
      return knownIf(file.collection === 'private' && file.attachable_id === me(ctx))
    default:
      return 'missing'
  }
}

async function remove(ctx: Context, file: FileRow): Promise<Answer> {
  switch (file.attachable_type) {
    case 'course':
      return on(ctx, file, 'courses', course.update)
    case 'activity':
      return activity.within.update(ctx, file.attachable_id)
    case 'book_chapter':
      return on(ctx, file, 'book_chapters', bookChapter.update)
    case 'submission':
      return on(ctx, file, 'submissions', file.collection === 'feedback' ? submission.mark : submission.update)
    case 'post':
      return on(ctx, file, 'posts', post.update)
    case 'wiki_page':
      return on(ctx, file, 'wiki_pages', file.uploaded_by === me(ctx) ? wikiPage.update : wikiPage.moderate)
    default:
      return 'missing'
  }
}

export { remove as delete }

const viewCover = async (ctx: Context, owner: CourseRow): Promise<Answer> => ((await course.seeInCatalogue(ctx, owner)) === 'yes' ? 'yes' : course.view(ctx, owner))

/** Whoever may mark this work; the student once the mark is released, even if the activity is hidden later. */
async function viewFeedback(ctx: Context, work: Owners['submissions']): Promise<Answer> {
  const found = await findActivity(ctx, work.activity_id)
  const parent = found && (await findCourse(ctx, found.course_id))
  if (!parent) return 'missing'
  const seen = await course.view(ctx, parent)
  if (seen !== 'yes' || (await submission.mark(ctx, work)) === 'yes') return seen
  if (!(await submission.isMine(ctx, work)) || !(await submission.markIsFree(ctx, work))) return 'missing'

  const item = await ctx.db
    .selectFrom('grade_items')
    .leftJoin('grades', (join) => join.onRef('grades.grade_item_id', '=', 'grade_items.id').on('grades.user_id', '=', me(ctx)))
    .select(['grade_items.id', 'grade_items.is_visible', 'grades.is_hidden'])
    .where('grade_items.activity_id', '=', work.activity_id)
    .where('grade_items.deleted_at', 'is', null)
    .executeTakeFirst()
  if (!item?.is_visible) return 'missing'
  if (item.is_hidden === null) return 'yes'
  return knownIf((await grade.view(ctx, { grade_item_id: item.id, user_id: me(ctx), is_hidden: item.is_hidden })) === 'yes')
}
