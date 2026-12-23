<?php

namespace App\Models;

use App\Assignments\Dates;
use App\Availability\Availability as Restrictions;
use App\Availability\Result;
use App\Enums\Availability;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\People\Guests;
use App\Personal\OwnDates;
use App\Quizzes\Taking\Limits;
use Database\Factories\ActivityFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

#[Unguarded]
class Activity extends Model
{
    /** @use HasFactory<ActivityFactory> */
    use HasFactory, SoftDeletes;

    protected $attributes = [
        'is_visible' => true,
        'completion_rule' => 'none',
        'indent' => 0,
        'show_description' => false,
        'availability' => null, // the rules of "Restrict access"; availability() below is the result for one person
    ];

    protected function casts(): array
    {
        return [
            'is_visible' => 'boolean',
            'opens_at' => 'datetime',
            'due_at' => 'datetime',
            'closes_at' => 'datetime',
            'completion_rule' => CompletionRule::class,
            'show_description' => 'boolean',
            'expected_completion_at' => 'datetime',
            'availability' => 'array',
        ];
    }

    /**
     * The state of this activity for a student, by their own dates: with overrides and extensions.
     *
     * Staff get the state their students see, for badges. Whether staff may open it is up to
     * ActivityPolicy, so never refuse staff on this value. Anyone else gets Hidden.
     */
    public function availability(User $user): Availability
    {
        $course = $this->course;

        if (! $course || $this->trashed() || ! $this->is_visible || ! $this->section?->isShown()
            || ! $course->is_published || ! $course->hasStarted()
            || ! ($user->learnsIn($course) || $user->canMark($course) || Guests::reads($user, $course))) {
            return Availability::Hidden;
        }

        $access = $this->access($user);

        if (! $access->open) {
            return $access->shown ? Availability::Restricted : Availability::Hidden;
        }

        [$waits, $closed] = match (true) {
            $this->type === 'assignment' && $this->assignment !== null => [($own = Dates::for($this, $user))->notOpenYet(), $own->closed()],
            $this->type === 'quiz' && $this->quiz !== null => [($own = Limits::for($this, $user))->notYetOpen(), $own->closed()],
            default => [(bool) $this->opens_at?->isFuture(), $this->closes_at !== null && ! $this->closes_at->isFuture()],
        };

        if ($waits) {
            return Availability::NotYetOpen;
        }

        return $closed || $course->hasEnded() ? Availability::Closed : Availability::Open;
    }

    /**
     * Whether students cannot go in before the opening date.
     * The date is the one on this copy: Contents puts each student's own dates on what it returns.
     */
    public function waits(): bool
    {
        return ! $this->readsEarly() && (bool) $this->opens_at?->isFuture();
    }

    /** An assignment and a quiz say on their own page when they open, so students know what is coming. */
    public function readsEarly(): bool
    {
        return in_array($this->type, ['assignment', 'quiz'], true);
    }

    /** What "Restrict access" says about this activity and everything it sits inside. Staff always get in. */
    public function access(User $user): Result
    {
        return Restrictions::check($this, $user);
    }

    /**
     * Matches availability() for students in general: not Hidden. Includes activities that are not open yet.
     *
     * @param  Builder<self>  $query
     */
    public function scopeVisibleToStudents(Builder $query): void
    {
        $query->where('activities.is_visible', true)
            ->whereHas('section', fn (Builder $section) => $section->shown())
            ->whereHas('course', fn (Builder $course) => $course
                ->where('is_published', true)
                ->where(fn (Builder $dates) => $dates->whereNull('starts_at')->orWhere('starts_at', '<=', now())));
    }

    /**
     * What this user may see listed: for students, anything not Hidden; for staff, everything in their courses.
     *
     * @param  Builder<self>  $query
     */
    public function scopeVisibleTo(Builder $query, User $user): void
    {
        if ($user->managesSite()) {
            $query->whereHas('course');

            return;
        }

        $query->where(fn (Builder $either) => $either
            ->whereHas('course.enrolments', fn (Builder $enrolment) => $enrolment->active()
                ->whereBelongsTo($user)
                ->whereIn('role', [CourseRole::Teacher, CourseRole::Assistant]))
            ->orWhere(fn (Builder $student) => $student->visibleToStudents()->learntBy($user)
                ->whereNotIn('activities.id', Restrictions::hiddenIds($user))));
    }

    /**
     * Matches availability() === Open for a student, by their own dates.
     *
     * @param  Builder<self>  $query
     */
    public function scopeOpenTo(Builder $query, User $user): void
    {
        // An override can move a date either way, so these few are looked at one by one.
        $dates = OwnDates::of($user);
        $moved = static::query()->findMany($dates->activityIds())->map($dates->apply(...));
        $opened = $moved->reject(fn (self $activity) => (bool) $activity->opens_at?->isFuture())->modelKeys();
        $unclosed = $moved->filter(fn (self $activity) => $activity->closes_at?->isFuture() ?? true)->modelKeys();

        $query->visibleToStudents()->learntBy($user)
            ->whereNotIn('activities.id', Restrictions::closedIds($user))
            ->where(fn (Builder $opens) => $opens->whereIn('activities.id', $opened)->orWhere(fn (Builder $normal) => $normal
                ->whereNotIn('activities.id', $moved->modelKeys())
                ->where(fn (Builder $date) => $date->whereNull('opens_at')->orWhere('opens_at', '<=', now()))))
            ->whereHas('course', fn (Builder $course) => $course
                ->where(fn (Builder $dates) => $dates->whereNull('ends_at')->orWhere('ends_at', '>', now())))
            ->where(fn (Builder $closes) => $closes
                ->whereIn('activities.id', $unclosed)
                ->orWhere(fn (Builder $normal) => $normal
                    ->whereNotIn('activities.id', $moved->modelKeys())
                    ->where(fn (Builder $date) => $date->whereNull('closes_at')->orWhere('closes_at', '>', now())))
                ->orWhereHas('submissions', fn (Builder $submission) => $submission->current()
                    ->where(fn (Builder $by) => $by->where(fn (Builder $alone) => $alone->whereBelongsTo($user)->whereNull('group_id'))
                        ->orWhereIn('group_id', $user->groups->modelKeys()))
                    ->where('extended_until', '>', now())));
    }

    /**
     * In courses where this user is an active student.
     *
     * @param  Builder<self>  $query
     */
    public function scopeLearntBy(Builder $query, User $user): void
    {
        $query->whereHas('course.enrolments', fn (Builder $enrolment) => $enrolment->active()
            ->whereBelongsTo($user)
            ->where('role', CourseRole::Student));
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return BelongsTo<Section, $this> */
    public function section(): BelongsTo
    {
        return $this->belongsTo(Section::class);
    }

    /** @return BelongsTo<Grouping, $this> */
    public function grouping(): BelongsTo
    {
        return $this->belongsTo(Grouping::class);
    }

    /**
     * The inside of a subsection.
     *
     * @return HasOne<Section, $this>
     */
    public function subsection(): HasOne
    {
        return $this->hasOne(Section::class, 'parent_activity_id');
    }

    /** @return HasOne<Page, $this> */
    public function page(): HasOne
    {
        return $this->hasOne(Page::class);
    }

    /** @return HasOne<Link, $this> */
    public function link(): HasOne
    {
        return $this->hasOne(Link::class);
    }

    /** @return HasOne<FileResource, $this> */
    public function fileResource(): HasOne
    {
        return $this->hasOne(FileResource::class);
    }

    /** What opening this file really does: embed, download, open or popup. Files a browser cannot show are downloaded. */
    public function fileDisplay(File $file): string
    {
        $wanted = $this->fileResource->display ?? 'auto';

        return in_array($wanted, ['auto', 'embed'], true) ? ($file->kind() === 'other' ? 'download' : 'embed') : $wanted;
    }

    /** @return HasOne<Folder, $this> */
    public function folder(): HasOne
    {
        return $this->hasOne(Folder::class);
    }

    /** @return HasOne<Book, $this> */
    public function book(): HasOne
    {
        return $this->hasOne(Book::class);
    }

    /** @return HasOne<Choice, $this> */
    public function choice(): HasOne
    {
        return $this->hasOne(Choice::class);
    }

    /** @return HasOne<Assignment, $this> */
    public function assignment(): HasOne
    {
        return $this->hasOne(Assignment::class);
    }

    /** @return HasOne<Quiz, $this> */
    public function quiz(): HasOne
    {
        return $this->hasOne(Quiz::class);
    }

    /** @return HasOne<Forum, $this> */
    public function forum(): HasOne
    {
        return $this->hasOne(Forum::class);
    }

    /** @return HasOne<GradeItem, $this> */
    public function gradeItem(): HasOne
    {
        return $this->hasOne(GradeItem::class);
    }

    /** @return HasMany<Submission, $this> */
    public function submissions(): HasMany
    {
        return $this->hasMany(Submission::class);
    }

    /** @return HasMany<QuizSlot, $this> the questions of a quiz, in order */
    public function slots(): HasMany
    {
        return $this->hasMany(QuizSlot::class)->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<QuizAttempt, $this> */
    public function attempts(): HasMany
    {
        return $this->hasMany(QuizAttempt::class);
    }

    /** @return HasMany<Discussion, $this> */
    public function discussions(): HasMany
    {
        return $this->hasMany(Discussion::class);
    }

    /** @return HasMany<ActivityCompletion, $this> */
    public function completions(): HasMany
    {
        return $this->hasMany(ActivityCompletion::class);
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }

    /** @return HasOne<Wiki, $this> */
    public function wiki(): HasOne
    {
        return $this->hasOne(Wiki::class);
    }

    /** @return HasOne<RecordSet, $this> */
    public function recordSet(): HasOne
    {
        return $this->hasOne(RecordSet::class);
    }

    /** @return HasOne<Workshop, $this> */
    public function workshop(): HasOne
    {
        return $this->hasOne(Workshop::class);
    }

    /** @return HasOne<Feedback, $this> */
    public function feedback(): HasOne
    {
        return $this->hasOne(Feedback::class);
    }

    /** @return HasOne<Glossary, $this> */
    public function glossary(): HasOne
    {
        return $this->hasOne(Glossary::class);
    }

    /** @return HasOne<Lesson, $this> */
    public function lesson(): HasOne
    {
        return $this->hasOne(Lesson::class);
    }

    /** @return HasOne<LtiActivity, $this> */
    public function ltiActivity(): HasOne
    {
        return $this->hasOne(LtiActivity::class);
    }
}
