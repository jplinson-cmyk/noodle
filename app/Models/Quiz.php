<?php

namespace App\Models;

use App\Enums\GradingMethod;
use App\Enums\QuestionBehaviour;
use App\Quizzes\ReviewOptions;
use Database\Factories\QuizFactory;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * review: ['during' => ['attempt' => bool, ...], 'immediately' => , 'open' => , 'closed' => ]; read it through App\Quizzes\ReviewOptions.
 */
#[Unguarded]
#[Hidden(['password'])]
class Quiz extends Model
{
    /** @use HasFactory<QuizFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'max_attempts' => 1,
        'grading_method' => 'highest',
        'time_expiry_action' => 'submit',
        'navigation' => 'free',
        'questions_per_page' => 1,
        'behaviour' => 'deferred',
        'shuffle_within' => false,
        'builds_on_last' => false,
        'decimals_grade' => 2,
        'show_user_picture' => 'none',
    ];

    protected function casts(): array
    {
        return [
            'grading_method' => GradingMethod::class,
            'behaviour' => QuestionBehaviour::class,
            'shuffle_within' => 'boolean',
            'builds_on_last' => 'boolean',
            'password' => 'hashed',
            'review' => 'array',
        ];
    }

    protected static function booted(): void
    {
        static::creating(fn (self $quiz) => $quiz->review ??= ReviewOptions::defaults());

        // Every quiz has a first section, even with no heading.
        static::created(fn (self $quiz) => $quiz->sections()->create(['position' => 1]));
    }

    /** Decimal places for question marks. */
    public function markDecimals(): int
    {
        return $this->decimals_marks ?? $this->decimals_grade;
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<QuizSection, $this> */
    public function sections(): HasMany
    {
        return $this->hasMany(QuizSection::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<QuizSlot, $this> */
    public function slots(): HasMany
    {
        return $this->hasMany(QuizSlot::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<QuizFeedbackBand, $this> highest band first */
    public function feedbackBands(): HasMany
    {
        return $this->hasMany(QuizFeedbackBand::class, 'activity_id')->orderByDesc('min_percent');
    }

    /** @return HasMany<QuizOverride, $this> */
    public function overrides(): HasMany
    {
        return $this->hasMany(QuizOverride::class, 'activity_id');
    }

    /** @return HasMany<QuizAttempt, $this> */
    public function attempts(): HasMany
    {
        return $this->hasMany(QuizAttempt::class, 'activity_id');
    }
}
