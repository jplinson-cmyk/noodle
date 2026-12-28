import type { Expression, SqlBool } from 'kysely'
import { choiceText, isAsked, type Value } from '../../../shared/feedback.ts'
import type { Context } from '../../core/context.ts'
import { itemsOf } from './questions.ts'

const inOrder = new Intl.Collator('en', { numeric: true })

/**
 * The answers counted, question by question. Whoever answers several options counts once, so their percentages can add up to more than 100.
 * Texts stand in alphabetical order and numbers from low to high, which says nothing about who answered when.
 */
export async function analysisOf(ctx: Context, activityId: number, where: Expression<SqlBool>) {
  const [items, rows] = await Promise.all([
    itemsOf(ctx, activityId),
    ctx.db
      .selectFrom('feedback_answers')
      .innerJoin('feedback_responses', 'feedback_responses.id', 'feedback_response_id')
      .select(['feedback_item_id', 'value'])
      .where(where)
      .where('value', 'is not', null)
      .execute(),
  ])
  const byItem = Map.groupBy(rows, (row) => row.feedback_item_id)

  return items
    .filter(({ type }) => isAsked(type))
    .map((item) => {
      const values = (byItem.get(item.id) ?? []).flatMap(({ value }) => (value === null ? [] : [value as NonNullable<Value>]))
      const picked = Map.groupBy(values.flat(), (one) => one)
      const choices = item.choices.map((choice) => ({ choice, count: picked.get(choice.id)?.length ?? 0 }))
      return {
        id: item.id,
        prompt: item.prompt,
        several: item.choices.length > 0 && item.style === 'checkbox',
        answered: values.length,
        average: average(
          item.type === 'numeric' ? values.map((value) => [Number(value), 1]) : item.type === 'rated' ? choices.map(({ choice, count }) => [choice.value ?? 0, count]) : [],
        ),
        choices: choices.map(({ choice, count }) => ({ id: choice.id, text: choiceText(choice), count, percent: values.length ? (100 * count) / values.length : 0 })),
        texts: item.choices.length > 0 ? [] : values.map(String).sort(inOrder.compare),
      }
    })
}

/** Of numbers with how often each was given. */
function average(all: [value: number, count: number][]): number | null {
  const count = all.reduce((sum, [, count]) => sum + count, 0)
  return count === 0 ? null : all.reduce((sum, [value, count]) => sum + value * count, 0) / count
}
