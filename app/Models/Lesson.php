<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
#[Hidden(['password'])]
class Lesson extends Model
{
    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected function casts(): array
    {
        return [
            'shows_progress' => 'boolean',
            'shows_score' => 'boolean',
            'shows_menu' => 'boolean',
            'default_feedback' => 'boolean',
            'password' => 'encrypted',
            'allows_review' => 'boolean',
            'offers_retry' => 'boolean',
            'is_practice' => 'boolean',
            'custom_scoring' => 'boolean',
            'allows_retakes' => 'boolean',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<Activity, $this> */
    public function nextActivity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'next_activity_id');
    }

    /** @return HasMany<LessonPage, $this> */
    public function pages(): HasMany
    {
        return $this->hasMany(LessonPage::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<LessonAttempt, $this> */
    public function attempts(): HasMany
    {
        return $this->hasMany(LessonAttempt::class, 'activity_id');
    }
}
