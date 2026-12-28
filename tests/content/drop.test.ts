import { expect, test } from 'vitest'
import { dropped, type Outline } from '../../web/modules/content/dropped.ts'

const shown: Outline = {
  collapsed: [],
  sections: [
    { id: 1, isGeneral: true, activities: [{ id: 10 }] },
    { id: 2, isGeneral: false, activities: [{ id: 20 }, { id: 21, inside: { id: 9, activities: [{ id: 90 }] } }] },
    { id: 3, isGeneral: false, activities: [] },
    { id: 4, isGeneral: false, activities: [] },
  ],
}
const activities = ({ sections }: Outline) =>
  sections.map((section) => section.activities.map((activity) => (activity.inside ? [activity.id, activity.inside.activities.map(({ id }) => id)] : activity.id)))

test('what was dropped is shown in its new place at once', () => {
  const section = dropped(shown, { type: 'section', from: { group: 'sections', index: 0 }, to: { group: 'sections', index: 2 } })
  expect(section.sections.map(({ id }) => id)).toEqual([1, 3, 4, 2])

  const drop = (from: number, index: number, to: number, place: number) =>
    activities(dropped(shown, { type: 'activity', from: { group: String(from), index }, to: { group: String(to), index: place } }))
  expect(drop(2, 0, 2, 1)).toEqual([[10], [[21, [90]], 20], [], []])
  expect(drop(1, 0, 9, 1)).toEqual([[], [20, [21, [90, 10]]], [], []])
  expect(drop(9, 0, 3, 0)).toEqual([[10], [20, [21, []]], [90], []])
  // The answer of the server itself stays as it was.
  expect(activities(shown)).toEqual([[10], [20, [21, [90]]], [], []])
})
