<?php

namespace App\Models;

use Database\Factories\QuizSectionFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** Part of a quiz under one heading. Shuffling mixes questions inside a section only. */
#[Unguarded]
class QuizSection extends Model
{
    /** @use HasFactory<QuizSectionFactory> */
    use HasFactory;

    protected $attributes = ['shuffle' => false];

    protected function casts(): array
    {
        return ['shuffle' => 'boolean'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<QuizSlot, $this> */
    public function slots(): HasMany
    {
        return $this->hasMany(QuizSlot::class, 'section_id')->orderBy('position')->orderBy('id');
    }
}
