<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One row of a rubric or guide. max_points is for guides; a rubric's points sit on its levels. */
#[Unguarded]
class GradingCriterion extends Model
{
    protected $table = 'grading_criteria';

    protected function casts(): array
    {
        return ['max_points' => 'decimal:2'];
    }

    /** @return HasMany<GradingLevel, $this> */
    public function levels(): HasMany
    {
        return $this->hasMany(GradingLevel::class)->orderBy('points')->orderBy('id');
    }

    /** @return HasMany<GradingResult, $this> */
    public function results(): HasMany
    {
        return $this->hasMany(GradingResult::class);
    }
}
