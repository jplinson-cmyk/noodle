<?php

namespace App\Models;

use App\Enums\QuestionType;
use Database\Factories\QuestionFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

/** A question in the bank. Its wording and answers are in its versions; type copies the latest one, for filters. */
#[Unguarded]
class Question extends Model
{
    /** @use HasFactory<QuestionFactory> */
    use HasFactory, SoftDeletes;

    public const STATUSES = ['ready', 'draft'];

    protected $attributes = ['status' => 'ready'];

    protected function casts(): array
    {
        return ['type' => QuestionType::class];
    }

    /** @return BelongsTo<QuestionCategory, $this> */
    public function category(): BelongsTo
    {
        return $this->belongsTo(QuestionCategory::class);
    }

    /** @return HasMany<QuestionVersion, $this> newest first */
    public function versions(): HasMany
    {
        return $this->hasMany(QuestionVersion::class)->orderByDesc('number');
    }

    /** @return HasOne<QuestionVersion, $this> */
    public function latestVersion(): HasOne
    {
        return $this->hasOne(QuestionVersion::class)->ofMany('number', 'max');
    }

    /** @return HasMany<QuestionTag, $this> */
    public function tags(): HasMany
    {
        return $this->hasMany(QuestionTag::class)->orderBy('tag');
    }

    /** @return HasMany<QuizSlot, $this> */
    public function slots(): HasMany
    {
        return $this->hasMany(QuizSlot::class);
    }

    /** @return HasMany<QuizAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(QuizAnswer::class);
    }

    /** @return BelongsTo<User, $this> */
    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
