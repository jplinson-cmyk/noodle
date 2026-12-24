<?php

namespace Addons\Checklist\Models;

use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** kind is must, may or heading. */
#[Unguarded]
class ChecklistItem extends Model
{
    protected $table = 'checklist_items';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['due_at' => 'datetime'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<Activity, $this> the activity that ticks this item */
    public function linkedActivity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<ChecklistTick, $this> */
    public function ticks(): HasMany
    {
        return $this->hasMany(ChecklistTick::class);
    }
}
