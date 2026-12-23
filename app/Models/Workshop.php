<?php

namespace App\Models;

use App\Enums\WorkshopPhase;
use App\Enums\WorkshopStrategy;
use Database\Factories\WorkshopFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Workshop extends Model
{
    /** @use HasFactory<WorkshopFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'phase' => 'setup',
        'strategy' => 'accumulative',
        'assessment_points' => 20,
        'text_mode' => 'optional',
        'files_mode' => 'optional',
        'max_files' => 1,
        'late_submissions' => false,
        'self_assessment' => false,
        'feedback_mode' => 'optional',
        'examples_mode' => 'off',
        'auto_switch' => false,
        'strictness' => 3,
    ];

    protected function casts(): array
    {
        return [
            'phase' => WorkshopPhase::class,
            'strategy' => WorkshopStrategy::class,
            'assessment_points' => 'decimal:2',
            'late_submissions' => 'boolean',
            'self_assessment' => 'boolean',
            'submit_from' => 'datetime',
            'assess_from' => 'datetime',
            'assess_until' => 'datetime',
            'auto_switch' => 'boolean',
            'error_grades' => 'array',
            'scheduled_allocation' => 'array',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<GradeItem, $this> */
    public function assessmentItem(): BelongsTo
    {
        return $this->belongsTo(GradeItem::class, 'assessment_item_id');
    }

    /** @return HasMany<WorkshopCriterion, $this> */
    public function criteria(): HasMany
    {
        return $this->hasMany(WorkshopCriterion::class, 'activity_id')->orderBy('position')->orderBy('id');
    }

    /**
     * People's own work, without the examples staff made.
     *
     * @return HasMany<WorkshopSubmission, $this>
     */
    public function submissions(): HasMany
    {
        return $this->hasMany(WorkshopSubmission::class, 'activity_id')->where('example_number', 0);
    }

    /** @return HasMany<WorkshopSubmission, $this> */
    public function examples(): HasMany
    {
        return $this->hasMany(WorkshopSubmission::class, 'activity_id')->where('example_number', '>', 0)->orderBy('id');
    }
}
