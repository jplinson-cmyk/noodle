<?php

namespace App\Models;

use App\Forums\ForumKind;
use Database\Factories\ForumFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Forum extends Model
{
    /** @use HasFactory<ForumFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'students_can_start' => true,
        'type' => 'general',
        'max_attachment_kb' => 10240,
        'max_attachments' => 9,
        'show_word_count' => false,
        'subscription_mode' => 'optional',
        'read_tracking' => 'optional',
        'block_period_days' => 0,
        'block_threshold' => 0,
        'warn_threshold' => 0,
        'rating_roles' => 'none',
        'rating_aggregate' => 'average',
        'rating_max' => 100,
        'completion_discussions' => 0,
        'completion_replies' => 0,
        'completion_posts' => 0,
    ];

    protected function casts(): array
    {
        return [
            'students_can_start' => 'boolean',
            'type' => ForumKind::class,
            'show_word_count' => 'boolean',
            'rating_from' => 'datetime',
            'rating_to' => 'datetime',
        ];
    }

    /** The other types can keep new topics to staff and still take replies. */
    public function isAnnouncements(): bool
    {
        return $this->type === ForumKind::General && ! $this->students_can_start;
    }

    /** How one mark for the whole forum is given: none, value or scale. The scale itself is on the grade item. */
    public function gradeType(): string
    {
        return match (true) {
            $this->rating_roles !== 'none' => 'none',
            $this->grade_max !== null => 'value',
            $this->activity?->gradeItem?->type === 'scale' => 'scale',
            default => 'none',
        };
    }

    /** Everyone in the course is always told about announcements. */
    public function subscriptionMode(): string
    {
        return $this->isAnnouncements() ? 'forced' : $this->subscription_mode;
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<Discussion, $this> */
    public function discussions(): HasMany
    {
        return $this->hasMany(Discussion::class, 'activity_id');
    }
}
