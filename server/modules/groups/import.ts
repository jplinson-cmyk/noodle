import { readFile } from 'node:fs/promises'
import { longestName, longestText } from '../../../shared/groups.ts'
import type { PersonContext } from '../../core/context.ts'
import { readCsv } from '../../core/csv.ts'
import { fieldErrors } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { createGroup } from '../../core/groups.ts'
import { ofFile } from '../../core/text.ts'
import { groupingsBy } from './groupings.ts'
import { alone, asKey, isKey } from './groups.ts'

/** The columns that are read, and how long a cell can be. */
const columns = { name: longestName, id_number: 100, description: longestText, enrolment_key: longestText, grouping: longestName }
type Row = Record<keyof typeof columns, string>
const mostRows = 1000

/** Makes a group for each row of a CSV file. Rows that cannot become one are skipped and counted, and the rest is made. */
export async function importGroups(ctx: PersonContext, courseId: number, upload: string): Promise<{ made: number; skipped: number }> {
  const { path } = await opened(ctx, upload, { only: ['csv', 'txt'], maxKb: 1024, field: 'file' })
  const [first = [], ...rows] = readCsv(ofFile(await readFile(onDisk(path)))).rows
  const titles = first.map((title) => title.trim().toLowerCase().replace(/\s+/g, '_'))
  if (!titles.includes('name')) fieldErrors({ file: 'The first row must hold column names, with at least "name".' })
  const read = (cells: string[]) => Object.fromEntries(Object.keys(columns).map((column) => [column, (cells[titles.indexOf(column)] ?? '').trim()])) as Row

  return alone(ctx, courseId, async (ctx, groups, courseKey) => {
    const names = new Set(groups.map((group) => group.name.toLowerCase()))
    const keys = new Set([courseKey, ...groups.map((group) => group.key)])
    const members: { group_id: number; grouping: string }[] = []
    let made = 0
    for (const row of rows.slice(0, mostRows).map(read)) {
      const tooLong = Object.entries(columns).some(([column, most]) => row[column as keyof Row].length > most)
      if (row.name === '' || tooLong || names.has(row.name.toLowerCase())) continue
      const key = asKey(row.enrolment_key)
      // Without a key when it is taken or the form would refuse it: the group is worth more than its key.
      const enrolment_key = key !== null && isKey(key) && !keys.has(key) ? key : null
      const group = await createGroup(ctx, courseId, { name: row.name, id_number: row.id_number || null, description: row.description || null, enrolment_key })
      if (row.grouping !== '') members.push({ group_id: group.id, grouping: row.grouping })
      names.add(row.name.toLowerCase())
      keys.add(enrolment_key)
      made++
    }

    if (members.length > 0) {
      const ids = await groupingsBy(ctx, courseId, [...new Set(members.map((member) => member.grouping))])
      const links = members.map(({ group_id, grouping }) => ({ group_id, grouping_id: ids.get(grouping) as number }))
      await ctx.db.insertInto('grouping_groups').values(links).execute()
    }
    return { made, skipped: rows.length - made }
  })
}
