<?php

namespace App\Workshop;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\WorkshopPhase;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopScore;
use App\Models\WorkshopSubmission;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;

/** The work people hand in, and the examples staff make. Callers authorise first. */
final class Submissions
{
    public static function own(Activity $activity, User $user): ?WorkshopSubmission
    {
        return WorkshopSubmission::where('activity_id', $activity->id)->where('example_number', 0)->where('user_id', $user->id)->first();
    }

    public static function started(Workshop $workshop): bool
    {
        return ! $workshop->submit_from?->isFuture();
    }

    /** May someone who has sent nothing yet still do so? */
    public static function takesNew(Workshop $workshop): bool
    {
        return self::started($workshop) && match ($workshop->phase) {
            WorkshopPhase::Submission => ! self::deadlinePassed($workshop) || $workshop->late_submissions,
            WorkshopPhase::Assessment => $workshop->late_submissions,
            default => false,
        };
    }

    public static function takesChanges(Workshop $workshop): bool
    {
        return $workshop->phase === WorkshopPhase::Submission && self::started($workshop) && ! self::deadlinePassed($workshop);
    }

    public static function deadlinePassed(Workshop $workshop): bool
    {
        return (bool) $workshop->activity->due_at?->isPast();
    }

    /** Examples this person still has to try. Only those with a reference assessment count. */
    public static function untriedExamples(Workshop $workshop, User $user): int
    {
        return $workshop->examples_mode === 'off' ? 0 : $workshop->examples()
            ->whereHas('assessments', fn (Builder $reference) => $reference->where('weight', '>', 0))
            ->whereDoesntHave('assessments', fn (Builder $own) => $own->where('user_id', $user->id)->whereNotNull('assessed_at'))
            ->count();
    }

    /**
     * @param  array{title: string, body: ?string}  $values
     * @param  array<UploadedFile>  $uploads
     * @param  list<int>  $removedFiles  ids of saved files to delete
     */
    public static function save(Activity $activity, User $by, array $values, array $uploads, array $removedFiles): WorkshopSubmission
    {
        return DB::transaction(function () use ($activity, $by, $values, $uploads, $removedFiles) {
            $submission = WorkshopSubmission::updateOrCreate(
                ['activity_id' => $activity->id, 'user_id' => $by->id, 'example_number' => 0],
                $values + ['submitted_at' => now()],
            );

            self::changeFiles($submission, $by, $uploads, $removedFiles);
            Audit::log('submission.submitted', $submission, $activity->course, ['title' => $submission->title]);
            Completion::record($activity, $by, 'submitted');

            return $submission;
        });
    }

    /**
     * @param  array{title: string, body: ?string}  $values
     * @param  array<UploadedFile>  $uploads
     * @param  list<int>  $removedFiles
     */
    public static function saveExample(Activity $activity, User $by, ?WorkshopSubmission $example, array $values, array $uploads, array $removedFiles): WorkshopSubmission
    {
        return DB::transaction(function () use ($activity, $by, $example, $values, $uploads, $removedFiles) {
            $example ??= new WorkshopSubmission([
                'activity_id' => $activity->id,
                'user_id' => $by->id,
                'example_number' => 1 + (int) WorkshopSubmission::where('activity_id', $activity->id)->max('example_number'),
                'submitted_at' => now(),
            ]);
            $example->fill($values)->save();
            self::changeFiles($example, $by, $uploads, $removedFiles);

            return $example;
        });
    }

    /** With its files, and everything people said about it. */
    public static function delete(WorkshopSubmission $submission): void
    {
        DB::transaction(function () use ($submission) {
            self::deleteAssessments($submission->assessments());
            $submission->files->each(fn (File $file) => FileStore::delete($file));
            $submission->delete();

            if (! $submission->isExample() && $submission->activity->completion_rule === CompletionRule::Submitted) {
                Completion::forget($submission->activity, $submission->user);
            }
        });
    }

    /** @param  Builder<WorkshopAssessment>|HasMany<WorkshopAssessment, *>  $assessments */
    public static function deleteAssessments($assessments): void
    {
        $ids = $assessments->pluck('workshop_assessments.id');

        WorkshopScore::whereIn('workshop_assessment_id', $ids)->delete();
        WorkshopAssessment::whereKey($ids)->delete();
    }

    /**
     * @param  array<UploadedFile>  $uploads
     * @param  list<int>  $removed
     */
    private static function changeFiles(WorkshopSubmission $submission, User $by, array $uploads, array $removed): void
    {
        $submission->files()->whereKey($removed)->get()->each(fn (File $file) => FileStore::delete($file));

        foreach ($uploads as $upload) {
            FileStore::store($submission, $upload, 'work', $by);
        }
    }
}
