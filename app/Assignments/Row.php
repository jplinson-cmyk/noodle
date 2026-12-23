<?php

namespace App\Assignments;

use App\Enums\SubmissionStatus;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\Submission;
use App\Models\User;
use Carbon\CarbonInterface;

/** One student in the submissions table. Staff learn from it that an unsent draft exists, never what is in it. */
final readonly class Row
{
    public function __construct(
        /** What the browser sends back to name this student: the user id, or the participant number while names are hidden. */
        public string $key,
        public string $name,
        public User $student,
        public ?Group $group,
        public ?Submission $current,
        /** The newest version that was sent. */
        public ?Submission $sent,
        public ?Grade $grade,
        public Dates $dates,
    ) {}

    /** The version staff mark. While a returned version is being rewritten that is still the one sent before. */
    public function work(): ?Submission
    {
        return $this->sent ?? $this->current;
    }

    /** The mark staff work with: held back until release, or already in the gradebook. */
    public function points(): ?float
    {
        $points = $this->holds() ? $this->work()->held_points : $this->ownGrade()?->points;

        return $points === null ? null : (float) $points;
    }

    public function feedback(): string
    {
        return (string) ($this->holds() ? $this->work()->waitingFeedback() : $this->ownGrade()?->feedback);
    }

    public function markedBy(): ?int
    {
        return $this->holds() ? $this->work()->held_by : $this->ownGrade()?->graded_by;
    }

    public function markedAt(): ?CarbonInterface
    {
        return $this->points() === null && $this->feedback() === '' ? null : ($this->holds() ? $this->work()->updated_at : $this->ownGrade()?->updated_at);
    }

    /** The gradebook's mark, unless it was given for an earlier version than the one to mark now. */
    private function ownGrade(): ?Grade
    {
        return $this->work()?->owns($this->grade) === false ? null : $this->grade;
    }

    /** Whether the mark is kept with the work instead of in the gradebook. */
    public function holds(): bool
    {
        return $this->work() !== null && ! $this->work()->markIsFree();
    }

    public function state(): WorkflowState
    {
        return $this->work()?->workflow_state ?? WorkflowState::NotMarked;
    }

    /** Whether the gradebook, or somebody with more rights, has the last word on this mark. */
    public function isFrozen(GradeItem $item, bool $mayRelease): bool
    {
        return ! in_array($this->state(), WorkflowState::choices($mayRelease), true)
            || (! $this->holds() && ($item->isLocked() || $this->grade?->locked || $this->grade?->overridden));
    }

    public function isReopened(): bool
    {
        return Submissions::wasReturned($this->current);
    }

    /** One of the list's filters: not_submitted, draft, to_mark, returned or marked. */
    public function status(): string
    {
        return match (true) {
            $this->isReopened() => 'returned',
            // The date shows that something was saved: a lock or an extension makes an empty draft without one.
            $this->sent === null => $this->current?->modified_at ? 'draft' : 'not_submitted',
            $this->sent->status === SubmissionStatus::Submitted => 'to_mark',
            default => 'marked',
        };
    }

    public function isLate(): bool
    {
        return (bool) $this->sent?->isLate($this->dates);
    }

    /** No work, no extension left and the deadline has gone. */
    public function isOverdue(): bool
    {
        return $this->sent === null && (bool) $this->dates->deadline()?->isPast();
    }

    /** Changes when anybody saves another mark or comment, so quick grading can notice. */
    public function fingerprint(): string
    {
        return md5($this->points().'|'.$this->feedback());
    }
}
