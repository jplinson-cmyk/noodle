<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/** One question, text or page break. What `options` holds depends on the type: see App\Feedback\Questions. */
#[Unguarded]
class FeedbackItem extends Model
{
    use SoftDeletes;

    protected $attributes = ['is_required' => false, 'prompt' => ''];

    protected function casts(): array
    {
        return ['is_required' => 'boolean', 'options' => 'array'];
    }

    /** @return HasMany<FeedbackAnswer, $this> */
    public function answers(): HasMany
    {
        return $this->hasMany(FeedbackAnswer::class);
    }
}
