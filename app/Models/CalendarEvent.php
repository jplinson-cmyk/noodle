<?php

namespace App\Models;

use App\Enums\CourseRole;
use Database\Factories\CalendarEventFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** type is user, group, course or site. A group event also holds the course of its group. Due dates are not stored here: they come from the activities. */
#[Unguarded]
class CalendarEvent extends Model
{
    /** @use HasFactory<CalendarEventFactory> */
    use HasFactory;

    protected function casts(): array
    {
        return ['starts_at' => 'datetime', 'ends_at' => 'datetime'];
    }

    /**
     * Own events, site events, and events of the courses this person is in. Students wait until a course is published.
     * Group events are for the members, teachers, and assistants whose course does not keep groups apart.
     *
     * @param  Builder<self>  $query
     */
    public function scopeVisibleTo(Builder $query, User $user): void
    {
        $mine = $user->enrolments->filter->isCurrent();
        $learning = $mine->where('role', CourseRole::Student)->pluck('course_id');

        $query->where(fn (Builder $any) => $any
            ->where('type', 'site')
            ->orWhere(fn (Builder $own) => $own->where('type', 'user')->where('user_id', $user->id))
            ->orWhere(fn (Builder $course) => $course->where(fn (Builder $kind) => $kind->where('type', 'course')
                ->orWhere(fn (Builder $group) => $group->where('type', 'group')->where(fn (Builder $reader) => $reader
                    ->whereIn('group_id', $user->groups->modelKeys())
                    ->orWhereIn('course_id', $mine->where('role', CourseRole::Teacher)->pluck('course_id'))
                    ->orWhereHas('course', fn (Builder $together) => $together->whereNot('group_mode', 'separate')
                        ->whereIn('id', $mine->where('role', CourseRole::Assistant)->pluck('course_id'))))))
                ->whereHas('course', fn (Builder $in) => $in
                    ->whereIn('id', $mine->pluck('course_id')->diff($learning))
                    ->orWhere(fn (Builder $learnt) => $learnt->whereIn('id', $learning)->where('is_published', true)))));
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
