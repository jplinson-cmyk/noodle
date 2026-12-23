<?php

namespace App\Models;

use Database\Factories\AssignmentFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Assignment extends Model
{
    /** @use HasFactory<AssignmentFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    /** The same values as the database, so an unsaved row behaves like a saved one. */
    protected $attributes = [
        'accepts_text' => true, 'accepts_files' => true, 'max_files' => 5,
        'require_submit' => true, 'require_statement' => false, 'reopen' => 'manual',
        'notify_graders' => false, 'notify_late' => false, 'notify_students' => true,
        'blind' => false, 'workflow' => false, 'allocation' => false, 'hide_grader' => false,
        'feedback_comments' => true, 'feedback_files' => true, 'offline_worksheet' => false, 'grading_method' => 'simple',
        'team_submission' => false, 'team_require_group' => false, 'team_all_submit' => false,
    ];

    protected function casts(): array
    {
        return [
            'remind_at' => 'datetime',
            'revealed_at' => 'datetime',
            ...array_fill_keys([
                'accepts_text', 'accepts_files', 'require_submit', 'require_statement', 'notify_graders', 'notify_late', 'notify_students',
                'blind', 'workflow', 'allocation', 'hide_grader', 'feedback_comments', 'feedback_files', 'offline_worksheet',
                'team_submission', 'team_require_group', 'team_all_submit',
            ], 'boolean'),
        ];
    }

    /** Staff see "Participant 4821" instead of a name until somebody reveals the names. */
    public function hidesNames(): bool
    {
        return $this->blind && $this->revealed_at === null;
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<Submission, $this> */
    public function submissions(): HasMany
    {
        return $this->hasMany(Submission::class, 'activity_id');
    }

    /** @return HasMany<AssignmentOverride, $this> */
    public function overrides(): HasMany
    {
        return $this->hasMany(AssignmentOverride::class, 'activity_id');
    }

    /** @return HasMany<GradingForm, $this> */
    public function gradingForms(): HasMany
    {
        return $this->hasMany(GradingForm::class, 'activity_id');
    }
}
