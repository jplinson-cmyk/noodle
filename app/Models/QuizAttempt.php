<?php

namespace App\Models;

use App\Enums\AttemptStatus;
use App\Enums\QuestionBehaviour;
use App\Files\FileStore;
use Database\Factories\QuizAttemptFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;

#[Unguarded]
class QuizAttempt extends Model
{
    /** @use HasFactory<QuizAttemptFactory> */
    use HasFactory;

    protected $attributes = ['current_page' => 1, 'behaviour' => 'deferred'];

    protected static function booted(): void
    {
        static::deleting(fn (QuizAttempt $attempt) => $attempt->files()->get()->each(fn (File $file) => FileStore::delete($file)));
    }

    protected function casts(): array
    {
        return [
            'status' => AttemptStatus::class,
            'behaviour' => QuestionBehaviour::class,
            'started_at' => 'datetime',
            'expires_at' => 'datetime',
            'submitted_at' => 'datetime',
        ];
    }

    public function isExpired(): bool
    {
        return $this->expires_at !== null && ! $this->expires_at->isFuture();
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<Quiz, $this> */
    public function quiz(): BelongsTo
    {
        return $this->belongsTo(Quiz::class, 'activity_id');
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * In the order this student saw them.
     *
     * @return HasMany<QuizAnswer, $this>
     */
    public function answers(): HasMany
    {
        return $this->hasMany(QuizAnswer::class)->orderBy('position');
    }

    /**
     * What the student added to essays. See App\Quizzes\EssayFiles.
     *
     * @return MorphMany<File, $this>
     */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
