<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One option picked by one person. Written only by App\Resources\Answers. */
#[Unguarded]
class ChoiceAnswer extends Model
{
    /** @return BelongsTo<ChoiceOption, $this> */
    public function option(): BelongsTo
    {
        return $this->belongsTo(ChoiceOption::class, 'choice_option_id');
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
