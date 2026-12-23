<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;

/** Written only by App\Workshop\Submissions and App\Workshop\Grading. */
#[Unguarded]
class WorkshopSubmission extends Model
{
    protected $attributes = ['example_number' => 0, 'is_published' => false];

    protected function casts(): array
    {
        return [
            'submitted_at' => 'datetime',
            'percent' => 'decimal:2',
            'override_percent' => 'decimal:2',
            'is_published' => 'boolean',
        ];
    }

    public function isExample(): bool
    {
        return $this->example_number > 0;
    }

    /** The grade that counts, 0 to 100. A person's decision beats the calculation. */
    public function finalPercent(): ?float
    {
        $percent = $this->override_percent ?? $this->percent;

        return $percent === null ? null : (float) $percent;
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<Workshop, $this> */
    public function workshop(): BelongsTo
    {
        return $this->belongsTo(Workshop::class, 'activity_id');
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return HasMany<WorkshopAssessment, $this> */
    public function assessments(): HasMany
    {
        return $this->hasMany(WorkshopAssessment::class)->orderBy('id');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
