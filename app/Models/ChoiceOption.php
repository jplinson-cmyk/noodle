<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** max_answers 0 means no limit. */
#[Unguarded]
class ChoiceOption extends Model
{
    protected $attributes = ['max_answers' => 0];

    /** @return HasMany<ChoiceAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(ChoiceAnswer::class);
    }
}
