<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One person assessing one submission. A row without assessed_at is still to do. */
#[Unguarded]
class WorkshopAssessment extends Model
{
    protected $attributes = ['weight' => 1];

    protected function casts(): array
    {
        return [
            'percent' => 'decimal:2',
            'assessed_at' => 'datetime',
            'quality_percent' => 'decimal:2',
            'quality_override' => 'decimal:2',
        ];
    }

    /** How good the assessing was, 0 to 100. A person's decision beats the calculation. */
    public function finalQuality(): ?float
    {
        $percent = $this->quality_override ?? $this->quality_percent;

        return $percent === null ? null : (float) $percent;
    }

    /** @return BelongsTo<WorkshopSubmission, $this> */
    public function submission(): BelongsTo
    {
        return $this->belongsTo(WorkshopSubmission::class, 'workshop_submission_id');
    }

    /**
     * The person assessing.
     *
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return HasMany<WorkshopScore, $this> */
    public function scores(): HasMany
    {
        return $this->hasMany(WorkshopScore::class);
    }
}
