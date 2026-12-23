<?php

namespace App\Assignments;

use App\Models\Activity;
use App\Models\GradingCriterion;
use App\Models\GradingForm;
use App\Models\GradingResult;
use App\Models\Submission;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/** Rubrics and marking guides: the form in use, the mark it works out, and what was picked. Callers authorise first. */
final class AdvancedGrading
{
    /** The rubric or guide markers use now. Null means a plain mark, also while the form is still a draft. */
    public static function activeForm(Activity $activity): ?GradingForm
    {
        $method = $activity->assignment->grading_method;

        return $method === 'simple' ? null : GradingForm::query()
            ->where('activity_id', $activity->id)->where('method', $method)->where('status', 'ready')
            ->with(['criteria.levels', 'comments'])->first();
    }

    /**
     * Checks what the marker picked against the form and works out the mark on the assignment's own scale.
     *
     * @param  array<int|string, array{level?: int|string|null, points?: int|float|string|null, comment?: ?string}>  $picks  by criterion id
     * @param  string  $field  where errors go
     * @return array{float, list<array<string, mixed>>} the mark and the rows to store
     */
    public static function work(GradingForm $form, array $picks, float $max, string $field = 'picks'): array
    {
        $errors = [];
        $rows = [];
        $earned = $lowest = $highest = 0.0;

        foreach ($form->criteria as $criterion) {
            $pick = (array) ($picks[$criterion->id] ?? []);
            $level = null;

            if ($form->method === 'rubric') {
                $level = $criterion->levels->firstWhere('id', (int) ($pick['level'] ?? 0));
                $points = $level === null ? null : (float) $level->points;
                $lowest += (float) $criterion->levels->min('points');
                $highest += (float) $criterion->levels->max('points');
            } else {
                $typed = $pick['points'] ?? null;
                $points = is_numeric($typed) && $typed >= 0 && $typed <= (float) $criterion->max_points ? round((float) $typed, 2) : null;
                $highest += (float) $criterion->max_points;
            }

            if ($points === null) {
                $errors["$field.{$criterion->id}"] = $form->method === 'rubric'
                    ? __('Choose a level.')
                    : __('Enter a score from 0 to :max.', ['max' => (float) $criterion->max_points]);

                continue;
            }

            $earned += $points;
            $rows[] = [
                'grading_criterion_id' => $criterion->id,
                'grading_level_id' => $level?->id,
                'points' => $points,
                'comment' => trim(mb_substr((string) ($pick['comment'] ?? ''), 0, 5000)) ?: null,
            ];
        }

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        // A rubric whose lowest levels are above 0 still starts at 0, unless the teacher chose to keep that minimum.
        $floor = $form->method === 'rubric' && ! $form->allows('keep_minimum') ? $lowest : 0.0;

        return [$highest > $floor ? round($max * ($earned - $floor) / ($highest - $floor), 2) : $max, $rows];
    }

    /** @param  list<array<string, mixed>>  $rows  from work() */
    public static function store(Submission $work, array $rows): void
    {
        foreach ($rows as $row) {
            GradingResult::query()->updateOrCreate(
                ['submission_id' => $work->id, 'grading_criterion_id' => $row['grading_criterion_id']],
                $row,
            );
        }
    }

    /** @return Collection<int, GradingResult> by criterion id */
    public static function results(GradingForm $form, ?Submission $work): Collection
    {
        return $work === null ? collect() : GradingResult::query()
            ->where('submission_id', $work->id)->whereIn('grading_criterion_id', $form->criteria->modelKeys())
            ->get()->toBase()->keyBy('grading_criterion_id');
    }

    public static function isUsed(GradingForm $form): bool
    {
        return GradingResult::query()->whereIn('grading_criterion_id', $form->criteria()->select('id'))->exists();
    }

    /**
     * Rows with an id change, rows without one are new, and rows left out go. Nothing a mark points at can go.
     *
     * @param  array{name: string, description: ?string, status: string, options: array<string, bool>, criteria: list<array<string, mixed>>, comments: list<string>}  $data
     */
    public static function save(Activity $activity, string $method, array $data): GradingForm
    {
        return DB::transaction(function () use ($activity, $method, $data) {
            $form = GradingForm::query()->updateOrCreate(
                ['activity_id' => $activity->id, 'method' => $method],
                collect($data)->only('name', 'description', 'status', 'options')->all(),
            );

            $keep = collect($data['criteria'])->pluck('id')->filter()->all();
            $form->criteria()->reorder()->whereKeyNot($keep)->get()->each(function (GradingCriterion $gone) {
                self::refuseIfUsed('grading_criterion_id', [$gone->id]);
                $gone->levels()->reorder()->delete();
                $gone->delete();
            });

            foreach (array_values($data['criteria']) as $position => $row) {
                // Found through the form, so an id from another assignment is a 404.
                $criterion = ($row['id'] ?? null) ? $form->criteria()->findOrFail($row['id']) : $form->criteria()->make();
                $criterion->fill([
                    'position' => $position,
                    'title' => $row['title'],
                    'student_text' => $row['student_text'] ?? null ?: null,
                    'marker_text' => $row['marker_text'] ?? null ?: null,
                    'max_points' => $method === 'guide' ? $row['max_points'] : null,
                ])->save();

                if ($method !== 'rubric') {
                    continue;
                }

                $goneLevels = $criterion->levels()->whereKeyNot(collect($row['levels'])->pluck('id')->filter()->all())->pluck('id')->all();
                self::refuseIfUsed('grading_level_id', $goneLevels);
                $criterion->levels()->reorder()->whereKey($goneLevels)->delete();

                foreach ($row['levels'] as $level) {
                    ($level['id'] ?? null ? $criterion->levels()->findOrFail($level['id']) : $criterion->levels()->make())
                        ->fill(['points' => $level['points'], 'body' => $level['body']])->save();
                }
            }

            $form->comments()->reorder()->delete();

            foreach (array_values(array_filter(array_map('trim', $data['comments']))) as $position => $body) {
                $form->comments()->create(['position' => $position, 'body' => $body]);
            }

            return $form;
        });
    }

    public static function copy(GradingForm $form, Activity $to): GradingForm
    {
        return self::save($to, $form->method, [
            ...$form->only('name', 'description', 'status', 'options'),
            'criteria' => $form->criteria->map(fn (GradingCriterion $criterion) => [
                ...$criterion->only('title', 'student_text', 'marker_text', 'max_points'),
                'levels' => $criterion->levels->map->only('points', 'body')->all(),
            ])->all(),
            'comments' => $form->comments->pluck('body')->all(),
        ]);
    }

    /** @param  list<int>  $ids */
    private static function refuseIfUsed(string $column, array $ids): void
    {
        if ($ids && GradingResult::query()->whereIn($column, $ids)->exists()) {
            throw ValidationException::withMessages(['criteria' => __('A criterion or level that was used for marking cannot be deleted. You can still change its text.')]);
        }
    }
}
