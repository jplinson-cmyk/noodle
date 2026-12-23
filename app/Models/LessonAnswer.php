<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One page seen (response and max_points null) or one try at a question. points is null until an essay is marked. */
#[Unguarded]
class LessonAnswer extends Model
{
    protected function casts(): array
    {
        return [
            'response' => 'array',
            'is_correct' => 'boolean',
            'points' => 'decimal:2',
            'max_points' => 'decimal:2',
        ];
    }

    /** @return BelongsTo<LessonAttempt, $this> */
    public function attempt(): BelongsTo
    {
        return $this->belongsTo(LessonAttempt::class, 'lesson_attempt_id');
    }

    /** @return BelongsTo<LessonPage, $this> */
    public function page(): BelongsTo
    {
        return $this->belongsTo(LessonPage::class, 'lesson_page_id')->withTrashed();
    }
}
