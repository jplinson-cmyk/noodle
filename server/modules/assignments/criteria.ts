import type { FormMethod, GradingForm } from '../../../shared/advanced-grading.ts'
import { type GradingResult, results } from '../../core/advanced-grading.ts'
import type { Context } from '../../core/context.ts'

/** A rubric or marking guide to read, with what was picked. Only what the reader may see is in it. */
export type CriteriaView = {
  method: FormMethod
  name: string
  description: string | null
  criteria: {
    id: number
    title: string
    studentText: string | null
    markerText: string | null
    maxPoints: number | null
    levels: { id: number; body: string; points: number | null; isPicked: boolean }[]
    /** What was given for it. */
    points: number | null
    comment: string | null
  }[]
}

export function viewOf(form: GradingForm, picked: Record<number, GradingResult>, forStaff: boolean): CriteriaView {
  const { method, options } = form
  const showPoints = forStaff || options.show_points
  const showComments = forStaff || method === 'guide' || options.show_comments
  return {
    method,
    name: form.name,
    description: form.description,
    criteria: form.criteria.map((criterion) => {
      const result = picked[criterion.id]
      return {
        id: criterion.id,
        title: criterion.title,
        studentText: criterion.student_text,
        markerText: forStaff ? criterion.marker_text : null,
        maxPoints: showPoints ? criterion.max_points : null,
        levels: criterion.levels.map(({ id, body, points }) => ({ id, body, points: showPoints ? points : null, isPicked: result?.grading_level_id === id })),
        points: showPoints ? (result?.points ?? null) : null,
        comment: showComments ? (result?.comment ?? null) : null,
      }
    }),
  }
}

/** The form with what was picked for this version, or null when nothing was. */
export async function pickedFor(ctx: Context, form: GradingForm | null, submissionId: number, forStaff: boolean): Promise<CriteriaView | null> {
  const picked = form ? await results(ctx, form, submissionId) : {}
  return form && Object.keys(picked).length > 0 ? viewOf(form, picked, forStaff) : null
}
