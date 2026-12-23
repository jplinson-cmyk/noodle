<?php

namespace App\Assignments;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Enums\SubmissionStatus;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\File;
use App\Models\Grade;
use App\Models\Group;
use App\Models\Submission;
use App\Models\SubmissionComment;
use App\Models\User;
use App\Notifications\Assignments\WorkReceived;
use App\Notifications\Assignments\WorkReturned;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;

/**
 * The only writer of submissions. Callers authorise first.
 *
 * A version is a draft until it is sent. Status "marked" means staff have nothing left to do on it:
 * it was marked, returned, or replaced by a newer version.
 *
 * Group work is one row for the whole group: group_id is set and user_id is the member it is filed under.
 */
class Submissions
{
    /** The highest version, whatever its status. For group work, the group's. */
    public static function current(Activity $activity, User $student): ?Submission
    {
        return self::versions($activity, $student)->first();
    }

    /**
     * Every version of this student's work, newest first.
     *
     * @return Builder<Submission>
     */
    public static function versions(Activity $activity, User $student): Builder
    {
        $team = self::team($activity, $student);

        return Submission::query()
            ->where('activity_id', $activity->id)
            ->when($team,
                fn (Builder $q) => $q->where('group_id', $team->id),
                fn (Builder $q) => $q->where('user_id', $student->id)->whereNull('group_id'))
            ->orderByDesc('number');
    }

    /** What policies check when the student has nothing saved yet. */
    public static function blank(Activity $activity, User $student): Submission
    {
        return (new Submission)->forceFill([
            'activity_id' => $activity->id,
            'user_id' => $student->id,
            'number' => 1,
            'status' => SubmissionStatus::Draft,
        ])->setRelation('activity', $activity)->setRelation('user', $student);
    }

    /** The group this student hands in with, or null when they work alone. */
    public static function team(Activity $activity, User $student): ?Group
    {
        return $activity->assignment?->team_submission ? Groups::mine($student, $activity)->first() : null;
    }

    /** Why this student cannot take part in group work, or null when they can. */
    public static function teamProblem(Activity $activity, User $student): ?string
    {
        if (! $activity->assignment->team_submission) {
            return null;
        }

        return match (Groups::mine($student, $activity)->count()) {
            0 => $activity->assignment->team_require_group
                ? __('You are not in a group, so you cannot hand in work. Ask your teacher to add you to one.') : null,
            1 => null,
            default => __('You are in more than one group for this assignment, so you cannot hand in work. Ask your teacher to correct it.'),
        };
    }

    /**
     * Everyone the work and its mark belong to.
     *
     * @return Collection<int, User>
     */
    public static function people(Submission $work): Collection
    {
        return $work->group_id === null
            ? collect([$work->user])
            : GradeBook::students($work->activity->course)
                ->whereIn('users.id', DB::table('group_members')->where('group_id', $work->group_id)->select('user_id'))
                ->get()->toBase();
    }

    /** Later versions only start as drafts when staff allow another attempt; "send again" is one step. */
    public static function wasReturned(?Submission $current): bool
    {
        return $current?->status === SubmissionStatus::Draft && $current->number > 1;
    }

    /** Work from current students that waits to be marked, oldest first. */
    public static function toMark(Activity $activity): Builder
    {
        return Submission::query()
            ->where('activity_id', $activity->id)
            ->where('status', SubmissionStatus::Submitted)
            ->where(fn (Builder $q) => $q
                ->whereNotNull('group_id')
                ->orWhereIn('user_id', GradeBook::students($activity->course)->reorder()->select('users.id')))
            ->orderBy('submitted_at')
            ->orderBy('id');
    }

    /** @param array<UploadedFile> $uploads */
    public static function saveDraft(Activity $activity, User $student, ?string $body, array $uploads = []): Submission
    {
        return DB::transaction(function () use ($activity, $student, $body, $uploads) {
            $draft = self::currentOrNew($activity, $student);

            // Members who already agreed agreed to the old text, so they are asked again.
            self::changeOrFail($draft, [SubmissionStatus::Draft], ['body' => $body, 'confirmed_by' => null, 'modified_at' => now()]);
            self::storeFiles($draft, $uploads, 'work', $student);

            return $draft->refresh();
        });
    }

    /**
     * For assignments without a "Submit assignment" step: saving sends the work, and sent work can still be edited.
     *
     * @param  array<UploadedFile>  $uploads
     */
    public static function saveSent(Activity $activity, User $student, ?string $body, array $uploads = []): Submission
    {
        return DB::transaction(function () use ($activity, $student, $body, $uploads) {
            if ($current = self::current($activity, $student)) {
                self::change($current, [SubmissionStatus::Submitted], ['status' => SubmissionStatus::Draft]);
            }

            $draft = self::saveDraft($activity, $student, $body, $uploads);
            self::submit($draft, $student);

            return $draft;
        });
    }

    /**
     * False when it was already sent, so a double click does nothing the second time.
     * When the whole group has to agree, the work stays a draft until the last member submits it.
     */
    public static function submit(Submission $draft, ?User $by = null): bool
    {
        return DB::transaction(function () use ($draft, $by) {
            $people = self::people($draft);

            if ($draft->group_id !== null && $draft->activity->assignment->team_all_submit) {
                // Locked before reading who agreed, so two members who submit at once both count.
                Submission::query()->whereKey($draft->id)->lockForUpdate()->first();
                $draft->refresh();
                $agreed = array_values(array_unique([...$draft->confirmed_by ?? [], $by->id ?? $draft->user_id]));
                self::changeOrFail($draft, [SubmissionStatus::Draft], ['confirmed_by' => json_encode($agreed)]);
                $draft->refresh();

                if ($people->pluck('id')->diff($agreed)->isNotEmpty()) {
                    return true;
                }
            }

            if (! self::change($draft, [SubmissionStatus::Draft], ['status' => SubmissionStatus::Submitted, 'submitted_at' => now()])) {
                return false;
            }

            $draft->refresh();
            self::keepFeedback($draft, $people);
            $people->each(fn (User $student) => Completion::record($draft->activity, $student, 'submitted'));
            Audit::log('submission.submitted', $draft, $draft->activity->course, ['number' => $draft->number]);
            self::tellMarkers($draft);

            return true;
        });
    }

    /**
     * Send a newer version in one step. The old one is kept but no longer needs marking.
     *
     * @param  array<UploadedFile>  $uploads
     * @param  iterable<File>  $kept  files of the old version that go along
     */
    public static function sendAgain(Submission $sent, ?string $body, array $uploads = [], ?User $by = null, iterable $kept = []): Submission
    {
        return DB::transaction(function () use ($sent, $body, $uploads, $by, $kept) {
            self::checkAttemptsLeft($sent);
            self::changeOrFail($sent, [SubmissionStatus::Submitted], ['status' => SubmissionStatus::Marked]);

            $next = self::nextDraft($sent, $body, $sent->extended_until, now());
            collect($kept)->each(fn (File $file) => FileStore::copy($file, $next));
            self::storeFiles($next, $uploads, 'work', $by ?? $sent->user);
            self::submit($next, $by);

            return $next;
        });
    }

    /** Empties a draft or, where sent work may be edited, work that is not marked yet. An extension stays. */
    public static function removeWork(Submission $work): void
    {
        DB::transaction(function () use ($work) {
            self::changeOrFail($work, [SubmissionStatus::Draft, SubmissionStatus::Submitted], [
                'status' => SubmissionStatus::Draft, 'body' => null, 'submitted_at' => null, 'confirmed_by' => null, 'modified_at' => null,
            ]);
            $work->files()->where('collection', 'work')->get()->each(fn ($file) => FileStore::delete($file));
            self::forgetSent($work);
        });
    }

    /** One file of work that may still change. Members of a group who already agreed are asked again. */
    public static function removeFile(Submission $work, int $fileId): void
    {
        $file = $work->files()->where('collection', 'work')->findOrFail($fileId);

        DB::transaction(function () use ($work, $file) {
            self::changeOrFail($work, [SubmissionStatus::Draft, SubmissionStatus::Submitted], ['confirmed_by' => null, 'modified_at' => now()]);
            FileStore::delete($file);
        });
    }

    /**
     * $points null saves the feedback only. $feedback null leaves the feedback as it is.
     *
     * @param  array<UploadedFile>  $uploads
     * @param  ?User  $only  for group work: give the mark to this member alone
     */
    public static function mark(Submission $work, User $marker, ?float $points, ?string $feedback, array $uploads = [], ?User $only = null): void
    {
        DB::transaction(function () use ($work, $marker, $points, $feedback, $uploads, $only) {
            $item = GradeBook::itemFor($work->activity);

            // A student without sent work can be marked too, for example with 0. Their draft stays theirs.
            // Feedback alone does not finish the work, unless there are no points to give.
            if ($work->status !== SubmissionStatus::Draft && ($points !== null || ! $item->takesPoints())) {
                self::closeLatest($work);
            }

            self::storeFiles($work, $uploads, 'feedback', $marker);

            if ($work->markIsFree()) {
                self::toGradeBook($work, $only ? collect([$only]) : self::people($work), $points, $feedback, $marker);
                self::reopenIfFailed($work);

                return;
            }

            $max = (float) $item->max_points;

            if ($points !== null && ! ($points >= 0 && $points <= $max)) {
                throw ValidationException::withMessages(['points' => __('Enter a mark from 0 to :max.', ['max' => $max])]);
            }

            $old = $work->only('held_points');
            $said = $work->waitingFeedback();
            $work->forceFill([
                'held_points' => $points === null ? null : round($points, 2),
                'held_feedback' => $feedback === null ? $said : (trim($feedback) ?: null),
                'held_by' => $marker->id,
            ])->save();
            Audit::log('submission.marked', $work, $work->activity->course, ['old' => $old, 'new' => $work->only('held_points')]
                + ($work->held_feedback === $said ? [] : ['feedback_changed' => true]));
        });
    }

    /** The row that carries a mark, a lock or an extension for a student who has sent nothing. */
    public static function currentOrNew(Activity $activity, User $student): Submission
    {
        return (self::current($activity, $student) ?? self::firstDraft($activity, $student))->setRelation('activity', $activity);
    }

    /** For GradeBook: a mark typed straight into the gradebook also takes the work off the marking list. */
    public static function markedInGradebook(Activity $activity, User $student): void
    {
        Submission::query()
            ->where('activity_id', $activity->id)
            ->where('user_id', $student->id)
            ->whereNull('group_id')
            ->where('status', SubmissionStatus::Submitted)
            ->update(['status' => SubmissionStatus::Marked]);
    }

    /** Released sends the mark to the gradebook. Going back from Released takes it out again. */
    public static function setState(Submission $work, WorkflowState $state, User $by): void
    {
        DB::transaction(function () use ($work, $state, $by) {
            $old = $work->workflow_state;

            if ($old === $state) {
                return;
            }

            if ($old === WorkflowState::Released && $work->markIsFree()) {
                self::holdAgain($work, $by);
            }

            $work->forceFill(['workflow_state' => $state])->save();
            Audit::log('submission.state_changed', $work, $work->activity->course, ['old' => $old->value, 'new' => $state->value]);
            self::sendHeldMark($work, $by);
        });
    }

    public static function allocate(Submission $work, ?User $marker): void
    {
        $work->forceFill(['marker_id' => $marker?->id])->save();
    }

    /** One way: afterwards staff see names, and marks that waited for this go to the gradebook. */
    public static function revealNames(Activity $activity, User $by): void
    {
        DB::transaction(function () use ($activity, $by) {
            $activity->assignment->forceFill(['revealed_at' => now()])->save();
            Audit::log('assignment.names_revealed', $activity, $activity->course);

            Submission::query()->with('user')->where('activity_id', $activity->id)
                ->where(fn (Builder $q) => $q->whereNotNull('held_points')->orWhereNotNull('held_feedback'))
                ->get()
                ->each(fn (Submission $work) => self::sendHeldMark($work->setRelation('activity', $activity), $by));
        });
    }

    /** "Automatically until pass", for marks that were saved before they became visible. */
    public static function reopenFailed(Activity $activity): void
    {
        Submission::query()->current()->with('user')
            ->where('activity_id', $activity->id)->where('status', SubmissionStatus::Marked)
            ->get()
            ->each(fn (Submission $work) => self::reopenIfFailed($work->setRelation('activity', $activity)));
    }

    /** Allow one more version. Any mark already given stays until it is replaced. */
    public static function reopen(Submission $sent, string $note, ?CarbonInterface $until = null): Submission
    {
        return DB::transaction(function () use ($sent, $note, $until) {
            self::closeLatest($sent);

            if (self::hasNewer($sent)) {
                self::refuse(__('This work was already returned to the student.'));
            }

            self::checkAttemptsLeft($sent);

            $next = self::nextDraft($sent, $sent->body, $until ?? $sent->extended_until, $sent->modified_at);
            $sent->files()->where('collection', 'work')->orderBy('id')->get()->each(fn (File $file) => FileStore::copy($file, $next));
            Audit::log('submission.reopened', $next, $sent->activity->course, ['note' => $note]);
            Notification::send(self::people($sent), new WorkReturned($sent->activity));

            return $next;
        });
    }

    /** Give the same version back to its writer to change. */
    public static function revertToDraft(Submission $sent): void
    {
        DB::transaction(function () use ($sent) {
            self::closeLatest($sent);
            self::changeOrFail($sent, [SubmissionStatus::Marked], ['status' => SubmissionStatus::Draft, 'submitted_at' => null, 'confirmed_by' => null]);
            Audit::log('submission.reverted', $sent, $sent->activity->course, ['number' => $sent->number]);
            self::forgetSent($sent);
        });
    }

    public static function lock(Activity $activity, User $student, bool $locked): void
    {
        $work = $locked ? self::currentOrNew($activity, $student) : self::current($activity, $student);

        $work?->forceFill(['locked' => $locked])->save();
    }

    /**
     * What staff wrote when they returned the work that led to this version.
     * shortcut: the note is read from its audit event; give submissions their own column if those events are ever pruned.
     */
    public static function returnNote(Submission $version): ?string
    {
        return AuditEvent::query()
            ->where('name', 'submission.reopened')
            ->where('subject_type', $version->getMorphClass())
            ->where('subject_id', $version->id)
            ->first()?->data['note'] ?? null;
    }

    /**
     * The mark each version was given, by version id: the gradebook's for the version it belongs to,
     * and for older versions the one that was replaced since: the points from the grade history, the feedback from the version.
     *
     * @param  Collection<int, Submission>  $versions  sent ones, newest first
     * @return Collection<int, Grade>
     */
    public static function marks(Grade $grade, Collection $versions): Collection
    {
        $owner = $versions->first(fn (Submission $version) => $version->owns($grade));
        $marks = $owner ? collect([$owner->id => $grade]) : collect();
        $older = $versions->where('number', '<', $owner?->number ?? 0);

        if ($older->isEmpty()) {
            return $marks;
        }

        $history = AuditEvent::query()->where('name', 'grade.changed')
            ->where('subject_type', $grade->getMorphClass())->where('subject_id', $grade->id)->orderBy('id')->get()
            ->filter(fn (AuditEvent $event) => array_key_exists('graded_by', $event->data['new'] ?? []));
        $until = $owner->submitted_at;

        foreach ($older as $version) {
            $given = $history->last(fn (AuditEvent $event) => $event->created_at->lt($until)
                && ($version->number === 1 || $event->created_at->gte($version->submitted_at)));
            $until = $version->submitted_at;

            // Older events have the text itself.
            $feedback = ((array) json_decode((string) $version->held_feedback, true))[$grade->user_id] ?? $given->data['new']['feedback'] ?? null;

            if ($given && array_filter([$given->data['new']['points'], $feedback], filled(...))) {
                $marks[$version->id] = (new Grade)->forceFill(['feedback' => $feedback, 'updated_at' => $given->created_at] + $given->data['new']);
            }
        }

        return $marks;
    }

    /** Null removes the personal deadline. */
    public static function extend(Activity $activity, User $student, ?CarbonInterface $until): void
    {
        $current = $until ? self::currentOrNew($activity, $student) : self::current($activity, $student);

        $current?->forceFill(['extended_until' => $until])->save();
    }

    public static function comment(Submission $work, User $by, string $body): SubmissionComment
    {
        return $work->comments()->create(['user_id' => $by->id, 'body' => $body]);
    }

    /** For "Reset course": deletes everyone's work, not the assignment, its rubric or overrides for groups. */
    public static function deleteAll(Activity $activity): void
    {
        DB::transaction(function () use ($activity) {
            Submission::query()->where('activity_id', $activity->id)->with('files')->chunkById(200, function (Collection $chunk) {
                $ids = $chunk->modelKeys();
                $chunk->flatMap->files->each(fn ($file) => FileStore::delete($file));
                DB::table('submission_comments')->whereIn('submission_id', $ids)->delete();
                DB::table('grading_results')->whereIn('submission_id', $ids)->delete();
                Submission::query()->whereKey($ids)->delete();
            });
            DB::table('assignment_participants')->where('activity_id', $activity->id)->delete();
            DB::table('assignment_overrides')->where('activity_id', $activity->id)->whereNotNull('user_id')->delete();
            $activity->assignment->forceFill(['revealed_at' => null])->save();
        });
    }

    /**
     * The teachers and assistants of the course.
     *
     * @return Collection<int, User>
     */
    public static function markers(Activity $activity): Collection
    {
        return $activity->course->users()->wherePivotNull('ended_at')->wherePivotIn('role', ['teacher', 'assistant'])
            ->whereNull('users.suspended_at')->orderBy('users.name')->get();
    }

    private static function firstDraft(Activity $activity, User $student): Submission
    {
        $team = self::team($activity, $student);

        if ($team === null) {
            return Submission::unguarded(fn () => Submission::query()->createOrFirst(
                ['activity_id' => $activity->id, 'user_id' => $student->id, 'number' => 1],
                ['status' => SubmissionStatus::Draft],
            ));
        }

        // Filed under the first member who has no row yet, so two members starting at once meet on the same row.
        $owner = $team->members()
            ->whereNotIn('users.id', Submission::query()->where('activity_id', $activity->id)->select('user_id'))
            ->orderBy('users.id')->first() ?? self::refuse(__('Your group cannot start this work. Ask your teacher for help.'));

        $draft = Submission::unguarded(fn () => Submission::query()->createOrFirst(
            ['activity_id' => $activity->id, 'user_id' => $owner->id, 'number' => 1],
            ['status' => SubmissionStatus::Draft, 'group_id' => $team->id],
        ));

        return $draft->group_id === $team->id ? $draft : self::refuse(__('Somebody else is starting this work right now. Try again.'));
    }

    private static function nextDraft(Submission $after, ?string $body, ?CarbonInterface $until, ?CarbonInterface $modified): Submission
    {
        $next = (new Submission)->forceFill([
            'activity_id' => $after->activity_id,
            'user_id' => $after->user_id,
            'group_id' => $after->group_id,
            'number' => $after->number + 1,
            'status' => SubmissionStatus::Draft,
            'body' => $body,
            'modified_at' => $modified,
            'extended_until' => $until,
            'marker_id' => $after->marker_id,
        ]);
        $next->save();

        return $next;
    }

    /**
     * The gradebook has room for one mark, so a mark for this version replaces the feedback on the one before.
     * That one keeps it, as {student id: text}, because the members of a group can have different feedback.
     *
     * @param  Collection<int, User>  $people
     */
    private static function keepFeedback(Submission $sent, Collection $people): void
    {
        $before = Submission::query()->where('activity_id', $sent->activity_id)->where('user_id', $sent->user_id)
            ->where('number', '<', $sent->number)->orderByDesc('number')->first();

        // A mark that still waits for its release is in the same column.
        if ($before === null || $before->held_by !== null || $before->held_points !== null) {
            return;
        }

        $said = GradeBook::itemFor($sent->activity)->grades()->whereIn('user_id', $people->pluck('id'))->whereNotNull('feedback')->pluck('feedback', 'user_id');
        $before->forceFill(['held_feedback' => $said->isEmpty() ? null : $said->toJson()])->save();
    }

    private static function checkAttemptsLeft(Submission $sent): void
    {
        if (! Dates::for($sent->activity, $sent->user)->allowsAfter($sent->number)) {
            self::refuse(__('No attempts are left for this work.'));
        }
    }

    private static function hasNewer(Submission $work, bool $sentOnly = false): bool
    {
        return Submission::query()
            ->where('activity_id', $work->activity_id)
            ->where('user_id', $work->user_id)
            ->where('number', '>', $work->number)
            ->when($sentOnly, fn (Builder $q) => $q->where('status', '!=', SubmissionStatus::Draft))
            ->exists();
    }

    /** Updating before looking for a newer version locks the row, so sending again and marking cannot cross. */
    private static function closeLatest(Submission $sent): void
    {
        self::changeOrFail($sent, [SubmissionStatus::Submitted, SubmissionStatus::Marked], ['status' => SubmissionStatus::Marked]);

        if (self::hasNewer($sent, sentOnly: true)) {
            self::refuse(__('The student has sent a newer version. Open that one instead.'));
        }

        $sent->refresh();
    }

    /** @param Collection<int, User> $people */
    private static function toGradeBook(Submission $work, Collection $people, ?float $points, ?string $feedback, User $marker): void
    {
        $item = GradeBook::itemFor($work->activity);

        // A marker who also studies in the course never marks themselves through their own group.
        $people->reject(fn (User $student) => $work->group_id !== null && $student->is($marker))
            ->each(function (User $student) use ($work, $item, $points, $feedback, $marker) {
                $grade = GradeBook::record($item, $student, $points, $feedback, $marker);

                // The same mark again for a newer version changes nothing, so the history is told here. See marks().
                if (! $grade->wasChanged() && $work->submitted_at !== null && $grade->updated_at->lt($work->submitted_at)) {
                    $same = $grade->only('points', 'graded_by');
                    Audit::log('grade.changed', $grade, $work->activity->course, ['student_id' => $student->id, 'source' => 'activity', 'old' => $same, 'new' => $same]);
                }

                $grade->touch(); // the date tells which version the mark is for
            });
    }

    /** Moves a waiting mark into the gradebook once nothing holds it back any more. */
    private static function sendHeldMark(Submission $work, User $by): void
    {
        if (! $work->markIsFree() || ($work->held_points === null && $work->waitingFeedback() === null)) {
            return;
        }

        self::toGradeBook(
            $work,
            self::people($work),
            $work->held_points === null ? null : (float) $work->held_points,
            (string) $work->held_feedback,
            User::find($work->held_by) ?? $by,
        );
        $work->forceFill(['held_points' => null, 'held_feedback' => null, 'held_by' => null])->save();
        self::reopenIfFailed($work);
    }

    /** Takes a mark out of the gradebook and keeps it with the work. */
    private static function holdAgain(Submission $work, User $by): void
    {
        $people = self::people($work);
        $grade = GradeBook::itemFor($work->activity)->grades()->whereIn('user_id', $people->pluck('id'))->first();

        if ($grade === null || ! $work->owns($grade)) {
            return;
        }

        $work->forceFill(['held_points' => $grade->points, 'held_feedback' => $grade->feedback, 'held_by' => $grade->graded_by ?? $by->id])->save();
        self::toGradeBook($work, $people, null, '', $by);
    }

    private static function reopenIfFailed(Submission $work): void
    {
        $item = GradeBook::itemFor($work->activity);

        if ($work->activity->assignment->reopen !== 'until_pass' || $item->pass_points === null || ! $item->is_visible
            || ! $work->markIsFree() || $work->status !== SubmissionStatus::Marked || $work->activity->course->hasEnded()
            || ! Dates::for($work->activity, $work->user)->allowsAfter($work->number) || self::hasNewer($work)) {
            return;
        }

        $points = $item->grades()->whereIn('user_id', self::people($work)->pluck('id'))->max('points');

        if ($points !== null && (float) $points < (float) $item->pass_points) {
            self::reopen($work, '');
        }
    }

    /** Undoes "hand in work" for completion when no sent version is left. */
    private static function forgetSent(Submission $work): void
    {
        $left = Submission::query()->where('activity_id', $work->activity_id)->where('user_id', $work->user_id)
            ->where('status', '!=', SubmissionStatus::Draft)->exists();

        if (! $left && $work->activity->completion_rule === CompletionRule::Submitted) {
            self::people($work)->each(fn (User $student) => Completion::forget($work->activity, $student));
        }
    }

    private static function tellMarkers(Submission $sent): void
    {
        $assignment = $sent->activity->assignment;

        if (! $assignment->notify_graders && ! $assignment->notify_late) {
            return;
        }

        $late = $sent->isLate(Dates::for($sent->activity, $sent->user));

        if (! $assignment->notify_graders && ! $late) {
            return;
        }

        $markers = $sent->marker_id ? User::query()->whereKey($sent->marker_id)->get() : self::markers($sent->activity);

        Notification::send(
            $markers->filter(fn (User $marker) => ! $marker->is($sent->user) && Groups::reaches($marker, $sent->user, $sent->activity)),
            new WorkReceived($sent->activity, $late),
        );
    }

    /**
     * @param  array<SubmissionStatus>  $from
     * @param  array<string, mixed>  $values
     */
    private static function change(Submission $submission, array $from, array $values): bool
    {
        return Submission::query()->whereKey($submission->id)->whereIn('status', $from)->update($values) === 1;
    }

    /**
     * @param  array<SubmissionStatus>  $from
     * @param  array<string, mixed>  $values
     */
    private static function changeOrFail(Submission $submission, array $from, array $values): void
    {
        if (! self::change($submission, $from, $values)) {
            self::refuse(__('This work changed while you had it open. Reload the page and try again.'));
        }
    }

    private static function refuse(string $message): never
    {
        throw ValidationException::withMessages(['submission' => $message]);
    }

    /** @param array<UploadedFile> $uploads */
    private static function storeFiles(Submission $submission, array $uploads, string $collection, User $by): void
    {
        foreach ($uploads as $upload) {
            FileStore::store($submission, $upload, $collection, $by);
        }
    }
}
