import { beforeEach, describe, expect, test } from 'vitest'
import type { Version } from '../../server/modules/questions/engine.ts'
import { toForm } from '../../server/modules/questions/fields.ts'
import { exportQuestions, importQuestions } from '../../server/modules/questions/transfer.ts'
import type { Format } from '../../shared/questions-pages.ts'
import { type Bank, openBank } from './bank-scene.ts'
import { forms } from './scene.ts'

let bank: Bank
beforeEach(async () => {
  bank = await openBank()
})

const into = async () => ({
  id: bank.category,
  name: (await bank.t.db.selectFrom('question_categories').select('name').where('id', '=', bank.category).executeTakeFirstOrThrow()).name,
})
const bring = async (format: Format, text: string, given: { nearest?: boolean; allOrNothing?: boolean } = {}) =>
  importQuestions(await bank.t.ctxOf(bank.teacher), bank.course.id, await into(), { format, text, fileCategories: true, nearest: false, allOrNothing: true, ...given })
const take = async (format: Format, writeCategories = true) =>
  exportQuestions(await bank.t.ctxOf(bank.teacher), bank.course.id, await into(), { format, subcategories: true, writeCategories })
type Row = Awaited<ReturnType<Bank['versions']>>[number]
const formOf = (row: Row) => toForm(row as unknown as Version & { name: string; default_mark: number })

describe('files that come in', () => {
  test('aiken', async () => {
    const result = await bring('aiken', 'What is 2 + 2?\nA. 3\nB. 4\nANSWER: B\n\nWhich one flies?\nA) Dog\nB) Bird\nANSWER: C\n', { allOrNothing: false })
    expect(result).toEqual({ names: ['What is 2 + 2?'], problems: ['Line 9: choice C does not exist.'] })

    const [only] = await bank.versions()
    const { content, answer_key: key } = only as unknown as { content: { options: { id: string; text: string }[] }; answer_key: { correct: string[] } }
    expect(content.options.find((option) => option.id === key.correct[0])?.text).toBe('4')
  })

  test('gift', async () => {
    const result = await bring(
      'gift',
      `// A comment with { brackets }
$CATEGORY: $course$/top/Space

::Planet:: Which is a planet? {=Mars#Yes ~The Sun#A star ~%50%Pluto####It was demoted.}

::Two:: Tick two {~%50%a ~%50%b ~%-100%c}

Water is wet {T#Touch it#Right}

Capital of France? {=Paris =%50%Lyon#Close}

Pi? {#3.14:0.01}

Between one and two {#1..2}

Match {=Dog -> Barks =Cat -> Meows =Cow -> Moos}

Explain gravity. {}

Two plus two {=4 ~5} is less than five.

An escaped \\{brace\\} and 2\\=2 {F}

Just some text to read.`,
    )
    expect(result.problems).toEqual([])
    expect(result.names).toHaveLength(11)

    const all = await bank.versions()
    expect(new Set(all.map((one) => one.category))).toEqual(new Set(['Space']))
    expect(all.map((one) => one.type)).toEqual([
      'single_choice',
      'multiple_choice',
      'true_false',
      'short_answer',
      'numeric',
      'numeric',
      'matching',
      'essay',
      'single_choice',
      'true_false',
      'description',
    ])
    expect(all[0]?.general_feedback).toBe('It was demoted.')
    expect(all[2]?.answer_key).toMatchObject({ feedback: { true: 'Right', false: 'Touch it' } })
    expect(all[5]?.answer_key).toMatchObject({ answers: [{ value: 1.5, tolerance: 0.5 }] })
    expect(all[8]?.text).toBe('Two plus two _____ is less than five.')
    expect(all[9]?.text).toBe('An escaped {brace} and 2=2')
  })

  // Two faults of the old version.
  test('gift: arrows are not lost, and only a question with a gap gets one', async () => {
    expect(await bring('gift', 'Match {=Dog -> Barks =Cat}')).toEqual({ names: [], problems: ['Match {=Dog -> Barks =Cat}: some answers have an arrow -> and others do not.'] })
    await bring('gift', 'Water is wet {T} Think of rain.')
    expect((await bank.versions())[0]?.text).toBe('Water is wet\n\nThink of rain.')
  })

  test('moodle xml', async () => {
    const result = await bring(
      'xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<quiz>
  <question type="category"><category><text>$course$/top/Biology/Cells//Tissue</text></category></question>
  <question type="multichoice">
    <name><text>Cells</text></name>
    <questiontext format="html"><text><![CDATA[<p>Pick <strong>one</strong> &amp; go<script>alert(1)</script></p>]]></text></questiontext>
    <generalfeedback format="html"><text>Done</text></generalfeedback>
    <defaultgrade>2.0000000</defaultgrade><penalty>0.3333333</penalty><single>true</single><shuffleanswers>1</shuffleanswers><answernumbering>ABCD</answernumbering>
    <answer fraction="100" format="html"><text><![CDATA[<p>Right</p>]]></text><feedback format="html"><text>Yes</text></feedback></answer>
    <answer fraction="33.333" format="html"><text>Almost</text><feedback format="html"><text></text></feedback></answer>
    <hint format="html"><text>Think</text><clearwrong/></hint>
    <tags><tag><text>Exam</text></tag></tags>
  </question>
  <question type="cloze"><name><text>Gap</text></name><questiontext format="html"><text>{1:SA:=Paris} {2:NM:=4} {:MC:=a~b}</text></questiontext></question>
  <question type="ddwtos"><name><text>Drag</text></name></question>
</quiz>`,
      { allOrNothing: false },
    )
    expect(result).toEqual({ names: ['Cells', 'Gap'], problems: ['Drag: questions of the type "ddwtos" cannot be imported.'] })

    const [cells, gap] = (await bank.versions()) as [Row, Row]
    expect(gap.default_mark).toBe(4)
    const parent = await bank.t.db.selectFrom('question_categories').select('name').where('id', '=', cells.above).executeTakeFirstOrThrow()
    expect([cells.category, parent.name]).toEqual(['Cells/Tissue', 'Biology'])

    const form = formOf(cells)
    expect(form).toMatchObject({
      text: 'Pick **one** & goalert(1)',
      default_mark: 2,
      penalty: 33.33333,
      shuffle: true,
      numbering: 'ABCD',
      choices: [
        { text: 'Right', fraction: 100 },
        { text: 'Almost', fraction: 33.33333 },
      ],
      hints: [{ text: 'Think', clear: true, count: false }],
    })
    expect(await bank.tagsOf(cells.question_id)).toEqual(['exam'])
  })

  test('dangerous and broken files are refused', async () => {
    const bomb = '<!DOCTYPE quiz [<!ENTITY a "aaaa"><!ENTITY f SYSTEM "file:///etc/passwd">]><quiz><question type="essay"><name><text>&f;</text></name></question></quiz>'
    expect((await bring('xml', bomb)).problems).toEqual(['This file has a document type, which is not allowed.'])
    for (const text of ['<quiz><question', '<html></html>', '<quiz>&f;</quiz>', '<quiz></quiz><quiz></quiz>', '<quiz></question></quiz>', ''])
      expect((await bring('xml', text)).problems, text).toEqual(['This is not a file with questions in Moodle XML.'])
    expect((await bring('gift', '// nothing\n')).problems).toEqual(['No questions were found in this file.'])
    expect(await bank.versions()).toEqual([])
  })

  test('mistakes stop the import or leave one question out', async () => {
    const file = 'Good {T}\n\nOdd grade {~%37%a ~%63%b}\n\nBroken {=a'
    const stopped = await bring('gift', file)
    expect(stopped).toEqual({ names: [], problems: ['Odd grade: Choose a grade from the list.', 'Broken {=a: the closing } is missing.'] })
    expect(await bank.versions()).toEqual([])

    expect((await bring('gift', file, { allOrNothing: false })).names).toEqual(['Good'])
    expect((await bring('gift', 'Good {T}\n\nOdd {~%51%a ~%49%b}', { nearest: true })).names).toEqual(['Good', 'Odd'])
  })

  // A fault of the old version: a category with the name of the one around it was left out.
  test('a category may have the name of the one above it', async () => {
    const { name } = await into()
    await bring('gift', `$CATEGORY: $course$/top/${name}/Cells/Cells\n\nWater is wet {T}`)
    const rows = await bank.t.db.selectFrom('question_categories').select(['id', 'parent_id', 'name']).orderBy('id').execute()
    expect(rows.map((row) => row.name)).toEqual([name, 'Cells', 'Cells'])
    expect(rows[2]?.parent_id).toBe(rows[1]?.id)
    // The second time they are there already.
    await bring('gift', `$CATEGORY: $course$/top/${name}/Cells/Cells\n\nWater is wet {T}`)
    expect((await bank.versions()).map((row) => row.category_id)).toEqual([rows[2]?.id, rows[2]?.id])
  })
})

describe('what goes out comes back the same', () => {
  test('as xml', async () => {
    const child = await bank.t.make.questionCategory({ course_id: bank.course.id, parent_id: bank.category, name: 'Plants / fungi' })
    for (const [type, fields] of Object.values(forms)) {
      const hints = type === 'essay' || type === 'description' ? {} : { hints: [{ text: 'Hint & "more"', clear: true, count: false }] }
      await bank.question(type, { ...fields, ...hints }, { category_id: child.id, tags: ['one'] })
    }
    const file = await take('xml')
    // Calculated has no counterpart.
    expect(file).toMatchObject({ count: Object.keys(forms).length - 1, left_out: 1 })

    const what = (rows: Row[]) =>
      rows
        .filter((row) => row.type !== 'calculated')
        .map((row) => {
          const form = formOf(row)
          return 'choices' in form ? { ...form, choices: form.choices.map(({ id: _, ...choice }) => choice) } : form
        })
    const before = await bank.versions()
    expect(await bring('xml', file.text)).toMatchObject({ problems: [] })
    const after = await bank.versions(before.at(-1)?.question_id)
    expect(what(after)).toEqual(what(before))
    expect(new Set(after.map((row) => row.category_id))).toEqual(new Set([child.id]))
    expect(await bank.tagsOf(after[0]?.question_id as number)).toEqual(['one'])
  })

  test('as gift', async () => {
    const text = 'Is 2=2, or a:b ~ {c} \\ #d?\n\nSecond paragraph'
    for (const name of ['single choice', 'multiple choice', 'true or false', 'matching', 'short answer'] as const)
      await bank.example(name, { text, general_feedback: 'End = done' })
    const file = await take('gift', false)
    const before = await bank.versions()
    expect((await bring('gift', file.text)).problems).toEqual([])

    const after = await bank.versions(before.at(-1)?.question_id)
    expect(new Set(after.map((row) => row.text))).toEqual(new Set([text]))
    expect(new Set(after.map((row) => row.general_feedback))).toEqual(new Set(['End = done']))
    const rows = (all: Row[]) =>
      all.map((row) => {
        const form = formOf(row)
        return 'choices' in form
          ? form.choices.map(({ id: _, ...choice }) => choice)
          : 'pairs' in form
            ? form.pairs
            : 'answers' in form
              ? form.answers
              : 'right' in form && form.right
      })
    expect(rows(after)).toEqual(rows(before))
  })

  test('as aiken only single choice fits', async () => {
    await bank.example('single choice', { text: 'Nearest to\nthe sun?' })
    await bank.example('essay')
    const file = await take('aiken')
    expect(file).toMatchObject({ count: 1, left_out: 1, text: 'Nearest to the sun?\nA. Mercury\nB. Venus\nC. Mars\nANSWER: A\n' })
  })
})
