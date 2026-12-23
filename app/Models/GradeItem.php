<?php

namespace App\Models;

use Database\Factories\GradeItemFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/** Type: value, scale (points are the place in the scale), text (feedback only) or none. */
#[Unguarded]
class GradeItem extends Model
{
    /** @use HasFactory<GradeItemFactory> */
    use HasFactory, SoftDeletes;

    protected $attributes = ['min_points' => 0, 'max_points' => 100, 'is_visible' => true, 'type' => 'value', 'extra_credit' => false, 'locked' => false];

    protected function casts(): array
    {
        return [
            'min_points' => 'decimal:2',
            'max_points' => 'decimal:2',
            'pass_points' => 'decimal:2',
            'weight' => 'decimal:2',
            'is_visible' => 'boolean',
            'extra_credit' => 'boolean',
            'locked' => 'boolean',
            'lock_after' => 'datetime',
            'hidden_until' => 'datetime',
        ];
    }

    /** Its own title when set (always, for a manual item), otherwise the activity's. */
    public function displayTitle(): string
    {
        return $this->title ?? $this->activity->title ?? '';
    }

    public function isLocked(): bool
    {
        return $this->locked || (bool) $this->lock_after?->isPast();
    }

    /** Text items and items without a grade never count. */
    public function takesPoints(): bool
    {
        return in_array($this->type, ['value', 'scale'], true);
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<GradeCategory, $this> */
    public function category(): BelongsTo
    {
        return $this->belongsTo(GradeCategory::class);
    }

    /** @return BelongsTo<Scale, $this> */
    public function scale(): BelongsTo
    {
        return $this->belongsTo(Scale::class)->withTrashed();
    }

    /** @return HasMany<Grade, $this> */
    public function grades(): HasMany
    {
        return $this->hasMany(Grade::class);
    }
}
