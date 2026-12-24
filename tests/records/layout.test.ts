import { expect, test } from 'vitest'
import { exampleTemplate, inputOf, markPlaces, openPlaces, placeIn, type RecordField, readAnswer, renameIn } from '../../shared/records.ts'

const field = (id: number, name: string, more: Partial<RecordField> = {}): RecordField => ({
  ...{ id, name, type: 'text', description: null, is_required: false, choices: null },
  ...more,
})
const fields = [field(1, 'My_name'), field(2, 'Notes'), field(3, '##author##')]
const place = (key: string) => `<span data-answer="${key}"></span>`

test('a layout has a place for each answer', () => {
  expect(openPlaces(markPlaces('Bird [[my_name]] by ##author##, ##added## and [[Unknown]]', fields))).toBe(
    `Bird ${place('f1')} by ${place('author')}, ${place('added')} and [[Unknown]]`,
  )
  // A field with the name of a fixed part is that field, and no part of it is read twice.
  expect(openPlaces(markPlaces('[[##author##]]', fields))).toBe(place('f3'))
})

test('no answer lands inside a tag, and the sign itself opens nothing', () => {
  expect(openPlaces(`<a title="${markPlaces('[[My_name]]', fields)}">${markPlaces('[[My_name]]', fields)}</a>`)).toBe(`<a title="">${place('f1')}</a>`)
  expect(openPlaces(markPlaces('\u{e000}f1\u{e000}', fields))).toBe('f1')
})

test('a new name is a new name in the layouts, in small and capital letters', () => {
  expect(renameIn('[[Name]] [[name]] [[Names]] Name', 'NAME', 'Title $&')).toBe('[[Title $&]] [[Title $&]] [[Names]] Name')
  expect(renameIn('##author## [[author]]', 'Author', 'Writer')).toBe('##author## [[Writer]]')
  expect(renameIn(null, 'a', 'b')).toBeNull()
})

test('a layout to start from has every field, with its name as it is', () => {
  expect(exampleTemplate(fields.slice(0, 2))).toBe('**My\\_name**  \n[[My_name]]\n\n**Notes**  \n[[Notes]]')
})

test.each([
  ['007.50', '7.5'],
  ['-0', '0'],
  ['-0.0', '0'],
  ['100', '100'],
  ['-0.50', '-0.5'],
  ['123456789012345.12345678', '123456789012345.12345678'],
  ['1234567890123456', null],
  ['1.123456789', null],
  ['1,5', null],
  ['.5', null],
  ['5.', null],
  ['1e3', null],
])('the number %s is stored as %s', (typed, stored) => {
  const read = readAnswer(field(1, 'N', { type: 'number' }), typed)
  expect('value' in read ? read.value : null).toBe(stored)
})

test('a place needs two numbers on the globe', () => {
  expect(placeIn('51.50,-0.12')).toEqual(['51.5', '-0.12'])
  expect(['90.1, 0', '0, 181', '5', '1, 2, 3', 'a, b', ''].map(placeIn)).toEqual([null, null, null, null, null, null])
})

test('a choice that is no longer on the list is no answer in the form', () => {
  const menu = field(1, 'M', { type: 'menu', choices: ['a'] })
  const boxes = field(1, 'B', { type: 'checkbox', choices: ['a'] })
  expect([inputOf(menu, 'a'), inputOf(menu, 'b'), inputOf(boxes, '["a","b"]'), inputOf(boxes, 'broken')]).toEqual(['a', '', ['a'], []])
})
