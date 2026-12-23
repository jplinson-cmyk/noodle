<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;

/** One question on the entry form of a Database activity. App\Records\Fields says what each type does. */
#[Unguarded]
class RecordField extends Model
{
    use SoftDeletes;

    protected function casts(): array
    {
        return ['is_required' => 'boolean', 'choices' => 'array'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }
}
