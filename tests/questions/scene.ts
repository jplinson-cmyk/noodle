import { toVersion } from '../../server/modules/questions/fields.ts'
import type { QuestionType } from '../../shared/questions.ts'
import { blankForm, type QuestionForm, questionForm } from '../../shared/questions-form.ts'

export type Fields = Record<string, unknown>

const row = (text: string, fraction = 100, feedback = '', tolerance = 0) => ({ text, fraction, feedback, tolerance })
const choice = (id: string, text: string, fraction: number, feedback = '') => ({ id, text, fraction, feedback })

/** Fields of a good question of each type, on top of the blank form. */
export const forms = {
  'single choice': ['single_choice', { choices: [choice('aa', 'Mercury', 100, 'Yes'), choice('bb', 'Venus', 50, 'Close'), choice('cc', 'Mars', 0)], numbering: '123' }],
  'multiple choice': ['multiple_choice', { choices: [choice('aa', 'Mars', 50), choice('bb', 'Venus', 50), choice('cc', 'Moon', -50, 'A moon')], show_count: true }],
  'true or false': ['true_false', { right: 'false', feedback_true: 'No', feedback_false: 'Right' }],
  'short answer': ['short_answer', { answers: [row('Paris'), row('Par*', 50, 'Nearly')], case_sensitive: true }],
  numerical: [
    'numeric',
    {
      answers: [row('100', 100, '', 1)],
      unit_mode: 'required',
      unit_input: 'select',
      units: [
        { name: 'cm', multiplier: 1 },
        { name: 'm', multiplier: 0.01 },
      ],
    },
  ],
  essay: ['essay', { format: 'plain', lines: 15, template: 'Start here', grader_info: 'Look for the tilt' }],
  'essay with files': ['essay', { format: 'editor_files', attachments: -1, attachments_required: 2, file_types: 'pdf, docx', max_file_mb: 5 }],
  'essay of files only': ['essay', { format: 'none', attachments: 1 }],
  matching: [
    'matching',
    {
      pairs: [
        { stem: 'Dog', answer: 'Barks' },
        { stem: 'Cat', answer: 'Meows' },
        { stem: '', answer: 'Neighs' },
      ],
    },
  ],
  description: ['description', {}],
  'select missing words': [
    'gap_select',
    {
      text: 'The [[1]] chases the [[3]].',
      words: [
        { text: 'dog', group: 1 },
        { text: 'cow', group: 1 },
        { text: 'cat', group: 1 },
      ],
    },
  ],
  'embedded answers': [
    'cloze',
    { text: 'Capital: {1:SHORTANSWER:=Paris#Yes~%50%Lyon}. Pi: {2:NUMERICAL:=3.14:0.01}. Pick {1:MULTICHOICE:wrong~=right}. Tick {1:MULTIRESPONSE:=a~=b~c}.' },
  ],
  calculated: [
    'calculated',
    {
      text: 'What is {a} + {b}?',
      answers: [row('{a} + {b}', 100, '', 0.01)],
      wildcards: [
        { name: 'a', min: 1, max: 9, decimals: 1 },
        { name: 'b', min: 5, max: 5, decimals: 0 },
      ],
    },
  ],
  ordering: ['ordering', { items: [{ text: 'First' }, { text: 'Second' }, { text: 'Third' }] }],
} as const satisfies Record<string, readonly [QuestionType, Fields]>
export type FormName = keyof typeof forms
export const formNames = Object.keys(forms) as FormName[]

/** What the editor sends: every field of the type, already checked by the shared schema. */
export const formOf = (type: QuestionType, fields: Fields = {}): QuestionForm => questionForm.parse({ ...blankForm(type), name: `A ${type}`, text: 'Question text', ...fields })
export const versionOf = (type: QuestionType, fields: Fields = {}) => toVersion(formOf(type, fields))
export const versionNamed = (name: FormName) => versionOf(forms[name][0], forms[name][1])
