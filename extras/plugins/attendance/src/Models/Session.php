<?php

namespace Addons\Attendance\Models;

use App\Models\Activity;
use App\Models\Group;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** One meeting of the class. Without a group it is for everyone. Change it through Addons\Attendance\Attendance. */
#[Unguarded]
class Session extends Model
{
    protected $table = 'attendance_sessions';

    protected function casts(): array
    {
        return [
            'starts_at' => 'datetime',
            'minutes' => 'integer',
            'code_until' => 'datetime',
            'taken_at' => 'datetime',
        ];
    }

    public function takesCode(): bool
    {
        return $this->code !== null && (bool) $this->code_until?->isFuture();
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }

    /** @return HasMany<Mark, $this> */
    public function marks(): HasMany
    {
        return $this->hasMany(Mark::class, 'attendance_session_id');
    }
}
