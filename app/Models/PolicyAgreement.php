<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Proof that a person agreed to one version of a policy. Never changed or deleted. */
#[Unguarded]
class PolicyAgreement extends Model
{
    public $timestamps = false;

    protected function casts(): array
    {
        return ['agreed_at' => 'datetime'];
    }

    /** @return BelongsTo<SitePolicy, $this> */
    public function policy(): BelongsTo
    {
        return $this->belongsTo(SitePolicy::class, 'policy_id');
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
