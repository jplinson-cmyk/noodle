<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Someone asks for a copy of their personal data, or to have it erased. Write through App\Accounts\DataRequests. */
#[Unguarded]
#[Hidden(['path'])]
class DataRequest extends Model
{
    public const TYPES = ['export' => 'Copy of data', 'erase' => 'Erase data'];

    public const STATUSES = [
        'pending' => 'Waiting for approval',
        'processing' => 'In progress',
        'complete' => 'Complete',
        'rejected' => 'Rejected',
        'failed' => 'Failed',
        'expired' => 'Expired',
    ];

    /** Longer than the job may run. After this the job is lost, for example because no queue worker was running. */
    public const STALLED_MINUTES = 15;

    protected $attributes = ['status' => 'pending'];

    protected function casts(): array
    {
        return ['completed_at' => 'datetime'];
    }

    public function canDownload(): bool
    {
        return $this->type === 'export' && $this->status === 'complete' && $this->path !== null;
    }

    public function isStalled(): bool
    {
        return $this->status === 'processing' && $this->updated_at < now()->subMinutes(self::STALLED_MINUTES);
    }

    /** @param  Builder<self>  $query  requests an administrator can still answer, or answer again */
    public function scopeAnswerable(Builder $query): void
    {
        $query->where(fn (Builder $q) => $q
            ->whereIn('status', ['pending', 'failed'])
            ->orWhere(fn (Builder $q) => $q->where('status', 'processing')->where('updated_at', '<', now()->subMinutes(self::STALLED_MINUTES))));
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<User, $this> */
    public function requester(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requested_by');
    }

    /** @return BelongsTo<User, $this> */
    public function handler(): BelongsTo
    {
        return $this->belongsTo(User::class, 'handled_by');
    }
}
