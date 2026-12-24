<?php

namespace Addons\Wordgames\Models;

use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One round of one student. What "state" holds is up to Addons\Wordgames\Round. */
#[Unguarded]
class Play extends Model
{
    protected $table = 'wordgames_plays';

    protected function casts(): array
    {
        return [
            'state' => 'array',
            'score' => 'decimal:2',
            'started_at' => 'datetime',
            'finished_at' => 'datetime',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }
}
