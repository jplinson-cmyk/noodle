<?php

namespace App\Models;

use Database\Factories\GradeFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Write only through App\Grades\GradeBook::record(). */
#[Unguarded]
class Grade extends Model
{
    /** @use HasFactory<GradeFactory> */
    use HasFactory;

    protected $attributes = ['overridden' => false, 'is_filler' => false, 'excluded' => false, 'is_hidden' => false, 'locked' => false];

    protected function casts(): array
    {
        return [
            'points' => 'decimal:2',
            'activity_points' => 'decimal:2',
            'overridden' => 'boolean',
            'is_filler' => 'boolean',
            'excluded' => 'boolean',
            'is_hidden' => 'boolean',
            'hidden_until' => 'datetime',
            'locked' => 'boolean',
        ];
    }

    /** @return BelongsTo<GradeItem, $this> */
    public function gradeItem(): BelongsTo
    {
        return $this->belongsTo(GradeItem::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /**
     * The person who typed the mark; none means it is automatic.
     *
     * @return BelongsTo<User, $this>
     */
    public function marker(): BelongsTo
    {
        return $this->belongsTo(User::class, 'graded_by');
    }
}
