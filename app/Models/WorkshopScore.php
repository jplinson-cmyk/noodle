<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** What one assessment says about one criterion. */
#[Unguarded]
class WorkshopScore extends Model
{
    protected function casts(): array
    {
        return ['points' => 'decimal:2'];
    }

    /** @return BelongsTo<WorkshopCriterion, $this> */
    public function criterion(): BelongsTo
    {
        return $this->belongsTo(WorkshopCriterion::class, 'workshop_criterion_id');
    }
}
