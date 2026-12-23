<?php

namespace App\Models;

use App\Assignments\Dates;
use App\Assignments\WorkflowState;
use App\Enums\SubmissionStatus;
use Database\Factories\SubmissionFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Query\Builder as QueryBuilder;

/** Write only through App\Assignments\Submissions. The held_ columns are marks the student may not know about yet. */
#[Unguarded]
#[Hidden(['held_points', 'held_feedback', 'held_by', 'workflow_state', 'marker_id'])]
class Submission extends Model
{
    /** @use HasFactory<SubmissionFactory> */
    use HasFactory;

    protected $attributes = ['number' => 1, 'status' => 'draft', 'locked' => false, 'workflow_state' => 'not_marked'];

    protected function casts(): array
    {
        return [
            'status' => SubmissionStatus::class,
            'workflow_state' => WorkflowState::class,
            'submitted_at' => 'datetime',
            'modified_at' => 'datetime',
            'extended_until' => 'datetime',
            'locked' => 'boolean',
            'confirmed_by' => 'array',
            'held_points' => 'decimal:2',
        ];
    }

    /** Late is worked out, never stored, so moving a deadline or adding an extension corrects it. */
    public function isLate(?Dates $dates = null): bool
    {
        $deadline = $this->extended_until ?? ($dates ? $dates->due : $this->activity?->due_at);

        return $this->submitted_at !== null && $deadline !== null && $this->submitted_at->gt($deadline);
    }

    /** Whose work it is: the student's own, or that of a group they are in now. */
    public function isBy(User $user): bool
    {
        return $this->group_id === null
            ? $this->user_id === $user->getKey()
            : $user->groups->contains('id', $this->group_id);
    }

    /** A saved extension, a lock or a mark can make a row for a student who never wrote anything. */
    public function isEmpty(): bool
    {
        return blank($this->body) && $this->files->where('collection', 'work')->isEmpty();
    }

    /** Whether the writer may still change this version, apart from the dates. */
    public function isEditable(): bool
    {
        return ! $this->locked && ($this->status === SubmissionStatus::Draft
            || ($this->status === SubmissionStatus::Submitted && ! $this->activity->assignment->require_submit));
    }

    /**
     * Whether this mark was given for this version. The gradebook keeps one mark for each student,
     * so until a newer version is marked it still holds the one from before.
     */
    public function owns(?Grade $grade): bool
    {
        return $this->number === 1 || ($grade !== null && $this->submitted_at !== null && $this->markIsFree()
            && $grade->updated_at->gte($this->submitted_at)
            // Points take work off the marking list, so waiting work can only have feedback of its own.
            && ($this->status === SubmissionStatus::Marked || $grade->points === null));
    }

    /**
     * Feedback that waits for its release. Without a marker or points it is what an older version keeps for each
     * student, see Submissions::keepFeedback().
     */
    public function waitingFeedback(): ?string
    {
        return $this->held_by === null && $this->held_points === null ? null : $this->held_feedback;
    }

    /**
     * True when the mark may leave the marking pages: names are revealed, and the workflow, if used, says Released.
     * The gradebook decides after that whether the student sees it.
     */
    public function markIsFree(): bool
    {
        $assignment = $this->activity->assignment;

        return ! $assignment->hidesNames() && (! $assignment->workflow || $this->workflow_state === WorkflowState::Released);
    }

    /**
     * Only the newest submission of each student.
     *
     * @param  Builder<self>  $query
     */
    public function scopeCurrent(Builder $query): void
    {
        $query->whereNotExists(fn (QueryBuilder $newer) => $newer->from('submissions as newer')
            ->whereColumn('newer.activity_id', 'submissions.activity_id')
            ->whereColumn('newer.user_id', 'submissions.user_id')
            ->whereColumn('newer.number', '>', 'submissions.number'));
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }

    /** The person asked to mark it, when marking is shared out. */
    public function marker(): BelongsTo
    {
        return $this->belongsTo(User::class, 'marker_id');
    }

    /** @return HasMany<SubmissionComment, $this> */
    public function comments(): HasMany
    {
        return $this->hasMany(SubmissionComment::class);
    }

    /** @return HasMany<GradingResult, $this> */
    public function results(): HasMany
    {
        return $this->hasMany(GradingResult::class);
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
