<?php

namespace App\Models;

use App\Settings\Settings;
use Database\Factories\AuditEventFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphTo;

/** Append only. Write through App\Audit\Audit::log(). */
#[Unguarded]
class AuditEvent extends Model
{
    /** @use HasFactory<AuditEventFactory> */
    use HasFactory, MassPrunable;

    public const UPDATED_AT = null;

    /** Kept with the address they came from. */
    public const SIGN_INS = ['user.login', 'user.login_failed', 'user.two_step_failed'];

    protected function casts(): array
    {
        return ['data' => 'array'];
    }

    /**
     * Only page views and sign-ins expire; every other event is kept.
     *
     * @return Builder<self>
     */
    public function prunable(): Builder
    {
        $days = (int) Settings::get('audit_retention_days');

        return self::query()
            ->whereIn('name', ['activity.viewed', 'course.viewed', ...self::SIGN_INS])
            ->where('created_at', '<', $days > 0 ? now()->subDays($days) : '1970-01-01'); // 0 keeps them
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class)->withTrashed();
    }

    /** @return MorphTo<Model, $this> */
    public function subject(): MorphTo
    {
        return $this->morphTo()->withTrashed();
    }
}
