<?php

namespace App\Models;

use App\Enums\CourseRole;
use Database\Factories\EnrolmentFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One person in one course. Listed as a participant until ended_at is set; current, so with access,
 * only while also active and between its dates.
 */
#[Unguarded]
class Enrolment extends Model
{
    /** @use HasFactory<EnrolmentFactory> */
    use HasFactory;

    protected $attributes = [
        'status' => 'active',
        'method' => 'manual',
        'method_enabled' => true,
    ];

    protected function casts(): array
    {
        return [
            'role' => CourseRole::class,
            'starts_at' => 'datetime',
            'ends_at' => 'datetime',
            'method_enabled' => 'boolean',
            'last_accessed_at' => 'datetime',
            'expiry_warned_at' => 'datetime',
            'ended_at' => 'datetime',
            'completed_at' => 'datetime',
            'self_completed_at' => 'datetime',
            'completed_activity_ids' => 'array',
        ];
    }

    public function isCurrent(): bool
    {
        return $this->ended_at === null && $this->state() === 'active';
    }

    /** active, suspended or not_current: what the participants page shows. */
    public function state(): string
    {
        return match (true) {
            $this->status === 'suspended' => 'suspended',
            $this->method_enabled === false, $this->starts_at?->isFuture(), $this->ends_at !== null && ! $this->ends_at->isFuture() => 'not_current',
            default => 'active',
        };
    }

    /**
     * People with access now: the query form of isCurrent().
     *
     * @param  Builder<self>  $query
     */
    public function scopeActive(Builder $query): void
    {
        self::whereCurrent($query);
    }

    /**
     * For any query that has the enrolments table in it, such as a many-to-many relation.
     *
     * @param  Builder<covariant Model>  $query
     */
    public static function whereCurrent(Builder $query): void
    {
        $query->whereNull('enrolments.ended_at')
            ->where('enrolments.status', 'active')
            ->where('enrolments.method_enabled', true)
            ->where(fn (Builder $from) => $from->whereNull('enrolments.starts_at')->orWhere('enrolments.starts_at', '<=', now()))
            ->where(fn (Builder $to) => $to->whereNull('enrolments.ends_at')->orWhere('enrolments.ends_at', '>', now()));
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<User, $this> */
    public function enrolledBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'enrolled_by');
    }

    /** @return BelongsTo<EnrolmentMethod, $this> */
    public function enrolmentMethod(): BelongsTo
    {
        return $this->belongsTo(EnrolmentMethod::class, 'method_id');
    }
}
