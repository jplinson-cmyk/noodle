<?php

namespace App\Workshop;

use App\Audit\Audit;
use App\Enums\WorkshopStrategy;
use App\Grades\GradeBook;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopCriterion;
use App\Models\WorkshopScore;
use App\Models\WorkshopSubmission;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Turns assessments into two grades for each person: one for their work, one for how well they assessed.
 * Everything is kept as a percentage until it goes to the gradebook.
 */
final class Grading
{
    public const STRICTNESS = [1 => 'Very lax', 2 => 'Lax', 3 => 'Fair', 4 => 'Strict', 5 => 'Very strict'];

    /** How many percent each percent of difference from the best assessment costs. */
    private const COST = [1 => 0.5, 2 => 0.75, 3 => 1.0, 4 => 1.5, 5 => 2.0];

    /** Once someone has used the assessment form it can no longer change. */
    public static function formInUse(Workshop $workshop): bool
    {
        return WorkshopScore::whereIn('workshop_criterion_id', WorkshopCriterion::where('activity_id', $workshop->activity_id)->select('id'))->exists();
    }

    /** Is there an assessment form with what the grading strategy needs? The strategy can change after the form was written. */
    public static function formReady(Workshop $workshop): bool
    {
        $criteria = $workshop->loadMissing('criteria.levels')->criteria;

        return $criteria->isNotEmpty() && match ($workshop->strategy) {
            WorkshopStrategy::Errors => filled($workshop->error_grades),
            WorkshopStrategy::Rubric => $criteria->every(fn (WorkshopCriterion $criterion) => $criterion->levels->pluck('points')->unique()->count() > 1),
            default => true,
        };
    }

    /**
     * Saves one person's assessment of one submission. For an example, the staff assessment is the
     * reference everyone compares with: there is one, with weight 1. What people try for practice has weight 0.
     *
     * @param  array<int, array{points: ?float, level: ?int, comment: ?string}>  $answers  keyed by criterion id
     */
    public static function assess(WorkshopSubmission $submission, User $by, array $answers, ?string $feedback): WorkshopAssessment
    {
        return DB::transaction(function () use ($submission, $by, $answers, $feedback) {
            $workshop = $submission->workshop->loadMissing('criteria.levels');
            $reference = $submission->isExample() && $by->canTeach($submission->activity->course);

            $assessment = ($reference ? self::reference($submission) : null)
                ?? $submission->assessments()->firstOrNew(['user_id' => $by->id], ['weight' => $submission->isExample() && ! $reference ? 0 : 1]);
            $assessment->fill(['feedback' => $feedback, 'assessed_at' => now()])->save();

            foreach ($workshop->criteria as $criterion) {
                $answer = $answers[$criterion->id];

                $assessment->scores()->updateOrCreate(['workshop_criterion_id' => $criterion->id], [
                    'workshop_level_id' => $answer['level'],
                    'points' => $answer['points'],
                    'comment' => $answer['comment'],
                ]);
            }

            $assessment->update(['percent' => self::percent($workshop, self::shares($workshop, $assessment->scores()->get()))]);

            return $assessment;
        });
    }

    /** The staff assessment of an example. */
    public static function reference(WorkshopSubmission $example): ?WorkshopAssessment
    {
        return $example->assessments()->where('weight', '>', 0)->first();
    }

    /** Works out both grades for everyone, from all assessments made so far. Grades set by a person stay. */
    public static function calculate(Workshop $workshop): void
    {
        $workshop->load('criteria.levels');

        DB::transaction(fn () => $workshop->submissions()->with('assessments.scores')
            ->chunkById(100, fn (Collection $submissions) => $submissions->each(fn (WorkshopSubmission $submission) => self::settle($workshop, $submission))));
    }

    /**
     * The grade for assessing, 0 to 100: the average over everything the person was asked to assess.
     * What they did not do counts as 0.
     *
     * @param  iterable<int>|null  $userIds
     * @return Collection<int, float> keyed by user id
     */
    public static function assessingPercents(Workshop $workshop, ?iterable $userIds = null): Collection
    {
        return WorkshopAssessment::whereHas('submission', fn (Builder $work) => $work->where('activity_id', $workshop->activity_id)->where('example_number', 0))
            ->when($userIds !== null, fn (Builder $query) => $query->whereIn('user_id', $userIds))
            ->get()->groupBy('user_id')
            ->map(fn (Collection $given) => round($given->avg(fn (WorkshopAssessment $one) => $one->finalQuality() ?? 0.0), 2));
    }

    /** Sends both grades to the gradebook. It does not show them: staff may have hidden them there. */
    public static function send(Workshop $workshop): void
    {
        self::calculate($workshop);

        $activity = $workshop->activity;
        $item = GradeBook::itemFor($activity);
        $second = $workshop->assessmentItem;
        $work = $workshop->submissions()->get()->keyBy('user_id');
        $assessing = self::assessingPercents($workshop);
        $saved = Grade::whereIn('grade_item_id', array_filter([$item->id, $second?->id]))->get()
            ->keyBy(fn (Grade $grade) => "$grade->grade_item_id-$grade->user_id");

        foreach (GradeBook::students($activity->course)->get() as $student) {
            self::record($item, $student, $saved->get("$item->id-$student->id"), $work->get($student->id)?->finalPercent(), (string) $work->get($student->id)?->feedback);

            if ($second) {
                self::record($second, $student, $saved->get("$second->id-$student->id"), $assessing->get($student->id));
            }
        }
    }

    /** May this student see this grade now? Staff can hide it in the gradebook, for everyone or for one person. */
    public static function shown(GradeItem $item, User $student): bool
    {
        return $item->is_visible && $item->grades()->where('user_id', $student->id)->where('is_hidden', true)->doesntExist();
    }

    /** Hides or shows both grades. Each person is told once, when the grades appear. */
    public static function show(Workshop $workshop, bool $visible): void
    {
        foreach (array_filter([GradeBook::itemFor($workshop->activity), $workshop->assessmentItem]) as $item) {
            GradeBook::updateItem($item, ['is_visible' => $visible]);
        }
    }

    public static function override(WorkshopSubmission $submission, User $by, ?float $percent, ?string $feedback, bool $publish): void
    {
        $submission->update([
            'override_percent' => $percent,
            'overridden_by' => $percent === null ? null : $by->id,
            'feedback' => $feedback,
            'is_published' => $publish,
        ]);

        Audit::log('grade.changed', $submission, $submission->activity->course, ['student_id' => $submission->user_id, 'percent' => $percent]);
    }

    public static function overrideAssessing(WorkshopAssessment $assessment, User $by, int $weight, ?float $percent, ?string $feedback): void
    {
        $assessment->update([
            'weight' => $weight,
            'quality_override' => $percent,
            'overridden_by' => $percent === null ? null : $by->id,
            'reviewer_feedback' => $feedback,
        ]);

        Audit::log('grade.changed', $assessment->submission, $assessment->submission->activity->course, [
            'student_id' => $assessment->user_id, 'weight' => $weight, 'assessing_percent' => $percent,
        ]);
    }

    /** A percentage as marks on this item, or null when there is none. */
    public static function points(?float $percent, ?GradeItem $item): ?float
    {
        return $percent === null || $item === null ? null : round($percent / 100 * (float) $item->max_points, 2);
    }

    /** The weighted average of the assessments, and how near each one is to the best of them. */
    private static function settle(Workshop $workshop, WorkshopSubmission $submission): void
    {
        $done = $submission->assessments->whereNotNull('assessed_at');
        $counting = $done->where('weight', '>', 0);
        $total = $counting->sum('weight');

        $submission->update(['percent' => $total === 0 ? null
            : round($counting->sum(fn (WorkshopAssessment $one) => $one->weight * (float) $one->percent) / $total, 2)]);

        $shares = $done->mapWithKeys(fn (WorkshopAssessment $one) => [$one->id => self::shares($workshop, $one->scores)]);
        $weights = self::weights($workshop);
        $judges = $total === 0 ? $done : $counting;

        // The best assessment is the one nearest to the average of all of them. Two can be equally near.
        $average = [];
        foreach (array_keys($weights) as $criterion) {
            $average[$criterion] = $judges->sum(fn (WorkshopAssessment $one) => max(1, $one->weight) * $shares[$one->id][$criterion])
                / max(1, $judges->sum(fn (WorkshopAssessment $one) => max(1, $one->weight)));
        }

        $gaps = $judges->mapWithKeys(fn (WorkshopAssessment $one) => [$one->id => round(self::distance($shares[$one->id], $average, $weights), 4)]);
        $best = $gaps->filter(fn (float $gap) => $gap === $gaps->min());

        foreach ($submission->assessments as $one) {
            $one->update(['quality_percent' => $one->assessed_at === null ? null : round(max(0, 100 - self::COST[$workshop->strictness]
                * $best->map(fn (float $gap, int $id) => self::distance($shares[$one->id], $shares[$id], $weights))->min()), 2)]);
        }
    }

    /**
     * How well each criterion was met, 0 to 1.
     *
     * @param  Collection<int, WorkshopScore>  $scores
     * @return array<int, float> keyed by criterion id
     */
    private static function shares(Workshop $workshop, Collection $scores): array
    {
        $scores = $scores->keyBy('workshop_criterion_id');

        return $workshop->criteria->mapWithKeys(function (WorkshopCriterion $criterion) use ($workshop, $scores) {
            $points = (float) $scores->get($criterion->id)?->points;
            $lowest = (float) $criterion->levels->min('points');
            $range = (float) $criterion->levels->max('points') - $lowest;

            return [$criterion->id => match ($workshop->strategy) {
                WorkshopStrategy::Accumulative => $points / (float) $criterion->max_points,
                WorkshopStrategy::Errors => $points > 0 ? 1.0 : 0.0,
                WorkshopStrategy::Rubric => $range > 0 ? ($points - $lowest) / $range : 1.0,
                WorkshopStrategy::Comments => 1.0,
            }];
        })->all();
    }

    /** @return array<int, float> how much each criterion counts, keyed by criterion id */
    private static function weights(Workshop $workshop): array
    {
        return $workshop->criteria->mapWithKeys(fn (WorkshopCriterion $criterion) => [$criterion->id => match ($workshop->strategy) {
            WorkshopStrategy::Rubric => (float) $criterion->levels->max('points') - (float) $criterion->levels->min('points'),
            WorkshopStrategy::Comments => 1.0,
            default => (float) $criterion->weight,
        }])->all();
    }

    /** @param  array<int, float>  $shares */
    private static function percent(Workshop $workshop, array $shares): float
    {
        $weights = self::weights($workshop);

        if ($workshop->strategy === WorkshopStrategy::Errors) {
            $mistakes = array_sum(array_intersect_key($weights, array_filter($shares, fn (float $share) => $share === 0.0)));

            // A number that is not in the table gets the grade of the nearest lower one.
            return (float) (collect($workshop->error_grades ?? [])->filter(fn ($grade, $count) => $count <= $mistakes)->sortKeys()->last() ?? 100);
        }

        $total = array_sum($weights);
        $earned = array_sum(array_map(fn (float $weight, float $share) => $weight * $share, $weights, $shares));

        return $total > 0 ? round(100 * $earned / $total, 2) : 100.0;
    }

    /**
     * The average difference between two assessments, 0 to 100.
     *
     * @param  array<int, float>  $one
     * @param  array<int, float>  $other
     * @param  array<int, float>  $weights
     */
    private static function distance(array $one, array $other, array $weights): float
    {
        $difference = 0.0;
        foreach ($weights as $criterion => $weight) {
            $difference += $weight * abs($one[$criterion] - $other[$criterion]);
        }

        return 100 * $difference / (array_sum($weights) ?: 1);
    }

    private static function record(GradeItem $item, User $student, ?Grade $saved, ?float $percent, ?string $feedback = null): void
    {
        $points = self::points($percent, $item);

        // No row for someone who did nothing, but a mark sent before is taken back. A mark that is already there needs no query.
        $same = $points === null
            ? $saved?->points === null
            : $saved?->points !== null && $saved->activity_points !== null
                && (float) $saved->points === $points && (float) $saved->activity_points === $points
                && ($feedback === null || (string) $saved->feedback === trim($feedback));

        if (! $same) {
            GradeBook::record($item, $student, $points, $feedback);
        }
    }
}
