import { shorten, squish } from '../../../../shared/questions.ts'
import type { Format, Found } from './format.ts'

const letter = (index: number) => String.fromCharCode(65 + index)

/** Plain multiple choice: a question on one line or more, choices "A. text" or "A) text", then "ANSWER: B". */
function read(text: string): (Found | string)[] {
  const questions: (Found | string)[] = []
  let prompt: string[] = []
  let choices = new Map<string, string>()

  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim()
    const answer = /^ANSWER:\s*([A-Z])\s*$/.exec(line)?.[1]
    const choice = /^([A-Z])[.)]\s+(.+)$/.exec(line)

    if (answer) {
      if (prompt.length === 0) questions.push(`Line ${index + 1}: there is no question before this answer.`)
      else if (!choices.has(answer)) questions.push(`Line ${index + 1}: choice ${answer} does not exist.`)
      else {
        const rows = [...choices].map(([letter, text]) => ({ text, fraction: letter === answer ? 100 : 0, feedback: '' }))
        questions.push({ type: 'single_choice', form: { name: shorten(prompt[0] as string, 80), text: prompt.join('\n'), choices: rows } })
      }
      prompt = []
      choices = new Map()
    } else if (choice && prompt.length > 0) {
      choices.set(choice[1] as string, choice[2] as string)
    } else if (line !== '') {
      if (choices.size > 0) {
        questions.push(`Line ${index + 1}: the question before it has no ANSWER line.`)
        prompt = []
        choices = new Map()
      }
      prompt.push(line)
    }
  }
  if (prompt.length > 0) questions.push('The last question has no ANSWER line.')
  return questions
}

export const aiken: Format = {
  types: ['single_choice'],
  read,
  write(questions) {
    const blocks = questions.flatMap(({ form }) => {
      if (form.type !== 'single_choice') return []
      const choices = form.choices.slice(0, 26)
      const right = Math.max(
        0,
        choices.findIndex((choice) => choice.fraction >= 100),
      )
      return [[squish(form.text), ...choices.map((choice, index) => `${letter(index)}. ${squish(choice.text)}`), `ANSWER: ${letter(right)}`].join('\n')]
    })
    return `${blocks.join('\n\n')}\n`
  },
}
