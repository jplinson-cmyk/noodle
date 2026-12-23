<?php

namespace App\Workshop;

use App\Audit\Audit;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopSubmission;
use Illuminate\Support\Facades\DB;

/** Who assesses whose work. An allocation is an assessment that is not done yet. Callers authorise first. */
final class Allocation
{
    /** @return array<string, mixed> what random allocation starts with */
    public static function defaults(): array
    {
        return ['per' => 'submission', 'count' => 3, 'other_groups' => false, 'replace' => false, 'without_submission' => false, 'self' => false];
    }

    public static function add(WorkshopSubmission $submission, User $reviewer): bool
    {
        $added = $submission->assessments()->firstOrCreate(['user_id' => $reviewer->id])->wasRecentlyCreated;

        if ($added) {
            Audit::log('workshop.allocated', $submission, $submission->activity->course, ['reviewer_id' => $reviewer->id]);
        }

        return $added;
    }

    /** Also deletes what the person already wrote about the submission. */
    public static function remove(WorkshopAssessment $assessment): void
    {
        DB::transaction(function () use ($assessment) {
            Submissions::deleteAssessments(WorkshopAssessment::whereKey($assessment->id));
            Audit::log('workshop.deallocated', $assessment->submission, $assessment->submission->activity->course, ['reviewer_id' => $assessment->user_id]);
        });
    }

    /**
     * Shares out the work at random and evenly. What was allocated before counts towards the number asked for,
     * so running it again only fills the gaps.
     *
     * @param  array<string, mixed>  $options  see defaults()
     * @return array{added: int, missing: int} missing: reviews nobody could be found for
     */
    public static function random(Workshop $workshop, array $options): array
    {
        return DB::transaction(function () use ($workshop, $options) {
            $activity = $workshop->activity;
            $people = GradeBook::students($activity->course)->pluck('id')->shuffle()->values();
            $place = $people->flip()->all();
            $work = $workshop->submissions()->whereIn('user_id', $people)->pluck('id', 'user_id')->all();

            if ($options['replace']) {
                Submissions::deleteAssessments(WorkshopAssessment::whereIn('workshop_submission_id', $work)->whereNull('assessed_at'));
            }

            $authors = $people->filter(fn (int $id) => isset($work[$id]))->values()->all();
            $reviewers = $options['without_submission'] ? $people->all() : $authors;
            $received = $given = array_fill_keys($people->all(), 0);
            $taken = [];

            foreach (WorkshopAssessment::whereIn('workshop_submission_id', $work)->get(['workshop_submission_id', 'user_id']) as $old) {
                $author = array_search($old->workshop_submission_id, $work, true);
                $taken["$author-$old->user_id"] = true;

                if ($author !== $old->user_id && isset($given[$old->user_id])) {
                    $received[$author]++;
                    $given[$old->user_id]++;
                }
            }

            $groups = self::groups($workshop);
            $separate = Groups::mode($activity) === 'separate';
            $fits = function (int $author, int $reviewer) use ($groups, $separate, $options): bool {
                $shared = array_intersect($groups[$author] ?? [], $groups[$reviewer] ?? []) !== [];

                return $separate
                    ? $shared || (! isset($groups[$author]) && ! isset($groups[$reviewer]))
                    : ! ($options['other_groups'] && $shared);
            };

            $bySubmission = $options['per'] === 'submission';
            $size = max(1, count($people));
            $new = [];
            $missing = 0;

            // One review each at a time, going round the same circle, so nobody gets much more than anyone else.
            for ($round = 1; $round <= $options['count']; $round++) {
                foreach ($bySubmission ? $authors : $reviewers as $person) {
                    if (($bySubmission ? $received : $given)[$person] >= $round) {
                        continue;
                    }

                    $other = collect($bySubmission ? $reviewers : $authors)
                        ->filter(function (int $other) use ($person, $bySubmission, $taken, $fits) {
                            [$author, $reviewer] = $bySubmission ? [$person, $other] : [$other, $person];

                            return $author !== $reviewer && ! isset($taken["$author-$reviewer"]) && $fits($author, $reviewer);
                        })
                        ->sortBy(fn (int $other) => ($bySubmission ? $given : $received)[$other] * $size + ($place[$other] - $place[$person] + $size) % $size)
                        ->first();

                    if ($other === null) {
                        $missing++;

                        continue;
                    }

                    [$author, $reviewer] = $bySubmission ? [$person, $other] : [$other, $person];
                    $taken["$author-$reviewer"] = true;
                    $received[$author]++;
                    $given[$reviewer]++;
                    $new[] = ['workshop_submission_id' => $work[$author], 'user_id' => $reviewer];
                }
            }

            if ($options['self'] && $workshop->self_assessment) {
                foreach ($authors as $author) {
                    if (! isset($taken["$author-$author"])) {
                        $new[] = ['workshop_submission_id' => $work[$author], 'user_id' => $author];
                    }
                }
            }

            foreach (array_chunk($new, 200) as $rows) {
                WorkshopAssessment::insert(array_map(fn (array $row) => $row + ['weight' => 1, 'created_at' => now(), 'updated_at' => now()], $rows));
            }

            Audit::log('workshop.allocated', $activity, $activity->course, ['added' => count($new), 'missing' => $missing]);

            return ['added' => count($new), 'missing' => $missing];
        });
    }

    /** @return array<int, list<int>> the groups of each person, keyed by user id */
    private static function groups(Workshop $workshop): array
    {
        return DB::table('group_members')->whereIn('group_id', Groups::in($workshop->activity)->modelKeys())
            ->get(['user_id', 'group_id'])->groupBy('user_id')
            ->map(fn ($rows) => $rows->pluck('group_id')->all())->all();
    }
}
