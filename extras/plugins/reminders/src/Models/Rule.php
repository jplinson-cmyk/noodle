<?php

namespace Addons\Reminders\Models;

use Addons\Reminders\Kind;
use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One reminder of a course: when it goes out, how often and what it says. */
#[Unguarded]
class Rule extends Model
{
    /** In one course. */
    public const int MOST = 10;

    protected $table = 'reminders_rules';

    protected $attributes = ['is_on' => false];

    protected function casts(): array
    {
        return ['kind' => Kind::class, 'days' => 'integer', 'max_times' => 'integer', 'is_on' => 'boolean', 'open_since' => 'datetime'];
    }

    /** @return BelongsTo<Course, $this> also one that was deleted, for the title in somebody's own data */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class)->withTrashed();
    }

    /** @return BelongsTo<Activity, $this> also one that was deleted, for its title in the list of what was sent */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class)->withTrashed();
    }

    /** @return HasMany<Sent, $this> */
    public function sent(): HasMany
    {
        return $this->hasMany(Sent::class, 'reminders_rule_id');
    }

    /** When it goes out, in one sentence. */
    public function when(): string
    {
        return match ($this->kind) {
            Kind::Away => trans_choice('After :count day without a visit to the course.|After :count days without a visit to the course.', $this->days),
            Kind::Never => trans_choice('When the course was never opened in the first :count day.|When the course was never opened in the first :count days.', $this->days),
            Kind::Unfinished => trans_choice('From :count day before the due date, while ":activity" is not finished.|From :count days before the due date, while ":activity" is not finished.', $this->days, ['activity' => $this->activity->title ?? __('an activity that is gone')]),
        };
    }

    /** The subject or the text as this student reads it. In one go, so a name that looks like one of the words stays a name. */
    public function write(string $text, User $student): string
    {
        return strtr($text, ['{name}' => $student->name, '{course}' => $this->course->title, '{activity}' => $this->activity->title ?? '']);
    }
}
