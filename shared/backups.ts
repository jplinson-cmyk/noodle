import { z } from 'zod'

/** What a backup holds. grades only with people. */
export type BackupOptions = { people: boolean; files: boolean; grades: boolean }
export type BackupStatus = 'queued' | 'running' | 'done' | 'failed'
export const isUnfinished = (status: BackupStatus): boolean => status === 'queued' || status === 'running'

export const contentsLabel = ({ people, grades }: Pick<BackupOptions, 'people' | 'grades'>): string =>
  people ? (grades ? 'Course and people' : 'Course and people, without grades') : 'Course only'

export const backupForm = z.object({ files: z.boolean(), people: z.boolean(), grades: z.boolean() })

/** Where the backup comes from: a file that was just uploaded, or one on this site. */
export const backupSource = z.union([z.object({ upload: z.string().min(1).max(4000) }), z.object({ backupId: z.number().int().positive() })])
export type BackupSource = z.infer<typeof backupSource>

export const fileForm = z.object({
  file: z
    .string()
    .max(4000)
    .nullable()
    .refine((file) => file !== null, 'Choose a backup file.'),
})

export const restoreForm = z.object({
  title: z.string().trim().min(1, 'Enter the full name.').max(200, 'Use at most 200 characters.'),
  code: z.string().trim().min(1, 'Enter the short name.').max(50, 'Use at most 50 characters.'),
  category_id: z
    .number()
    .int()
    .positive()
    .nullable()
    .refine((id) => id !== null, 'Choose a category.'),
  people: z.boolean(),
})
export type RestoreForm = z.input<typeof restoreForm>

/** What did not come along. check: activities and sections that stay hidden until somebody has looked at them; checks counts them all. */
export type RestoreNotes = { missing_people: number; missing_files: number; check: string[]; checks: number }
/** The last restore of a person. at: when they asked for it. */
export type RestoreState = { title: string; at: string } & ({ status: 'queued' } | { status: 'failed'; error: string } | { status: 'done'; course_id: number; notes: RestoreNotes })
