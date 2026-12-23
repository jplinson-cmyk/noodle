<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One run through a lesson. */
#[Unguarded]
class LessonAttempt extends Model
{
    protected function casts(): array
    {
        return [
            'started_at' => 'datetime',
            'expires_at' => 'datetime',
            'finished_at' => 'datetime',
            'percent' => 'decimal:2',
        ];
    }

    public function isOutOfTime(): bool
    {
        return $this->expires_at !== null && ! $this->expires_at->isFuture();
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

    /** @return HasMany<LessonAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(LessonAnswer::class)->orderBy('id');
    }
}
