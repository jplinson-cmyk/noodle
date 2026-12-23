<?php

namespace App\Models;

use App\Enums\Aggregation;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A group of grade items with its own total. The one without a parent is the course total. */
#[Unguarded]
class GradeCategory extends Model
{
    protected $attributes = [
        'aggregation' => 'natural',
        'exclude_empty' => true,
        'drop_lowest' => 0,
        'keep_highest' => 0,
        'max_points' => 100,
        'extra_credit' => false,
        'position' => 0,
        'min_points' => 0,
        'is_visible' => true,
        'locked' => false,
        'hides_partial_total' => false,
    ];

    protected function casts(): array
    {
        return [
            'aggregation' => Aggregation::class,
            'exclude_empty' => 'boolean',
            'max_points' => 'decimal:2',
            'weight' => 'decimal:2',
            'extra_credit' => 'boolean',
            'min_points' => 'decimal:2',
            'pass_points' => 'decimal:2',
            'is_visible' => 'boolean',
            'hidden_until' => 'datetime',
            'locked' => 'boolean',
            'hides_partial_total' => 'boolean',
        ];
    }

    public function displayTitle(): string
    {
        return $this->parent_id === null ? __('Course total') : (string) $this->name;
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return HasMany<GradeItem, $this> */
    public function items(): HasMany
    {
        return $this->hasMany(GradeItem::class, 'category_id');
    }
}
