<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One line of the assessment form. */
#[Unguarded]
class WorkshopCriterion extends Model
{
    protected $attributes = ['max_points' => 10, 'weight' => 1];

    protected function casts(): array
    {
        return ['max_points' => 'decimal:2'];
    }

    /** @return BelongsTo<Workshop, $this> */
    public function workshop(): BelongsTo
    {
        return $this->belongsTo(Workshop::class, 'activity_id');
    }

    /** @return HasMany<WorkshopLevel, $this> */
    public function levels(): HasMany
    {
        return $this->hasMany(WorkshopLevel::class)->orderBy('points')->orderBy('id');
    }
}
