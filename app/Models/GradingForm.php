<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A rubric or a marking guide. */
#[Unguarded]
class GradingForm extends Model
{
    /** What a new form starts with. Rubrics and guides each read the ones they know. */
    public const OPTIONS = [
        'preview' => true,
        'show_points' => true,
        'comments' => false,
        'show_comments' => false,
        'keep_minimum' => false,
    ];

    protected $attributes = ['status' => 'draft'];

    protected function casts(): array
    {
        return ['options' => 'array'];
    }

    public function allows(string $option): bool
    {
        return (bool) (($this->options ?? []) + self::OPTIONS)[$option];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<GradingCriterion, $this> */
    public function criteria(): HasMany
    {
        return $this->hasMany(GradingCriterion::class)->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<GradingComment, $this> */
    public function comments(): HasMany
    {
        return $this->hasMany(GradingComment::class)->orderBy('position')->orderBy('id');
    }
}
