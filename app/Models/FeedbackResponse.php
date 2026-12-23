<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One filled-in survey. user_id is null when it was anonymous. */
#[Unguarded]
class FeedbackResponse extends Model
{
    public $timestamps = false;

    protected function casts(): array
    {
        return ['submitted_at' => 'datetime'];
    }

    /** @param  int  $place  in the list by number, which is random, so it does not show the order people answered in */
    public function displayName(int $place): string
    {
        return $this->user_id === null
            ? __('Anonymous entry (:n)', ['n' => $place])
            : (string) $this->user?->name;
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

    /** @return HasMany<FeedbackAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(FeedbackAnswer::class);
    }
}
