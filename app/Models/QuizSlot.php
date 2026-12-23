<?php

namespace App\Models;

use Database\Factories\QuizSlotFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One place in a quiz: a bank question, or a question drawn at random from random_category_id when question_id is null.
 * position counts through the whole quiz from 1. page is the page number from 1.
 */
#[Unguarded]
class QuizSlot extends Model
{
    /** @use HasFactory<QuizSlotFactory> */
    use HasFactory;

    protected $attributes = ['mark' => 1, 'page' => 1, 'random_subcategories' => true];

    protected function casts(): array
    {
        return [
            'mark' => 'decimal:2',
            'random_subcategories' => 'boolean',
            'random_tags' => 'array',
        ];
    }

    public function isRandom(): bool
    {
        return $this->question_id === null;
    }

    /** The version a new attempt gets. Null for a random slot. */
    public function currentVersion(): ?QuestionVersion
    {
        return $this->version === null
            ? $this->question?->latestVersion
            : $this->question?->versions->firstWhere('number', $this->version);
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<QuizSection, $this> */
    public function section(): BelongsTo
    {
        return $this->belongsTo(QuizSection::class, 'section_id');
    }

    /** @return BelongsTo<Question, $this> */
    public function question(): BelongsTo
    {
        return $this->belongsTo(Question::class)->withTrashed();
    }

    /** @return BelongsTo<QuestionCategory, $this> */
    public function randomCategory(): BelongsTo
    {
        return $this->belongsTo(QuestionCategory::class, 'random_category_id');
    }
}
