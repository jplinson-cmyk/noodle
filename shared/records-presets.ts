import { z } from 'zod'
import { type FieldInput, fieldSchema, mostFields, templatesSchema } from './records.ts'

const field = (type: FieldInput['type'], name: string, is_required = false, choices: string[] | null = null) => ({ type, name, is_required, choices }) as FieldInput

/** Fields that come with Noodle, to start a database with. */
export const readyPresets: Record<'gallery' | 'journal' | 'sources' | 'projects', { label: string; description: string; fields: FieldInput[] }> = {
  gallery: {
    label: 'Picture gallery',
    description: 'One picture for each entry, with a title and a few words about it.',
    fields: [field('text', 'Title', true), field('picture', 'Picture', true), field('textarea', 'About this picture')],
  },
  journal: {
    label: 'Learning journal',
    description: 'Dated notes on what was learnt and what comes next. Turn on approval to keep entries private until you approve them.',
    fields: [
      field('date', 'Date', true),
      field('text', 'Topic', true),
      field('textarea', 'What I learnt', true),
      field('radio', 'How sure I feel', false, ['Not sure yet', 'Fairly sure', 'Very sure']),
    ],
  },
  sources: {
    label: 'Useful sources',
    description: 'A shared list of books, articles, videos and websites.',
    fields: [
      field('text', 'Name', true),
      field('menu', 'Kind', true, ['Book', 'Article', 'Video', 'Website', 'Other']),
      field('url', 'Address'),
      field('textarea', 'Why it helps'),
    ],
  },
  projects: {
    label: 'Project ideas',
    description: 'Proposals with a goal, the people involved and a document.',
    fields: [field('text', 'Project name', true), field('textarea', 'Goal', true), field('text', 'Who works on it'), field('date', 'Finished by'), field('file', 'Plan')],
  },
}

/** Marks a preset file, so any other JSON file is refused. */
export const presetFormat = 'noodle-database-1'
export const presetContent = templatesSchema.extend({
  fields: z.array(fieldSchema, { error: 'It has no fields.' }).min(1, 'It has no fields.').max(mostFields, `It has more than ${mostFields} fields.`),
})
export type Preset = z.output<typeof presetContent>
