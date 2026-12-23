<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** value is a list of option ids for choices, otherwise text or a number. */
#[Unguarded]
class FeedbackAnswer extends Model
{
    public $timestamps = false;

    protected function casts(): array
    {
        return ['value' => 'json'];
    }

    /** @return BelongsTo<FeedbackItem, $this> */
    public function item(): BelongsTo
    {
        return $this->belongsTo(FeedbackItem::class, 'feedback_item_id')->withTrashed();
    }
}
