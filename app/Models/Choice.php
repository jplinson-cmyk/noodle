<?php

namespace App\Models;

use Database\Factories\ChoiceFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** publish is never, answered, closed or always. */
#[Unguarded]
class Choice extends Model
{
    /** @use HasFactory<ChoiceFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'layout' => 'vertical',
        'allow_update' => false,
        'multiple' => false,
        'limit_answers' => false,
        'publish' => 'never',
        'show_names' => false,
        'show_unanswered' => false,
        'include_inactive' => false,
    ];

    protected function casts(): array
    {
        return [
            'allow_update' => 'boolean',
            'multiple' => 'boolean',
            'limit_answers' => 'boolean',
            'show_names' => 'boolean',
            'show_unanswered' => 'boolean',
            'include_inactive' => 'boolean',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<ChoiceOption, $this> */
    public function options(): HasMany
    {
        return $this->hasMany(ChoiceOption::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /** @return HasMany<ChoiceAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(ChoiceAnswer::class, 'activity_id');
    }
}
