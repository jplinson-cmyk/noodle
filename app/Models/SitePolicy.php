<?php

namespace App\Models;

use Database\Factories\SitePolicyFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/** A text people read and agree to. Agreements belong to one version. Write through App\Accounts\SitePolicies. */
#[Unguarded]
class SitePolicy extends Model
{
    /** @use HasFactory<SitePolicyFactory> */
    use HasFactory;

    public const TYPES = ['site' => 'Site policy', 'privacy' => 'Privacy policy', 'other' => 'Other policy'];

    public const AUDIENCES = ['signed_in' => 'People who are signed in', 'everyone' => 'Everyone, also visitors who are not signed in'];

    public const STATUSES = ['draft' => 'Draft', 'active' => 'Active', 'inactive' => 'Inactive'];

    protected $table = 'policies';

    protected $attributes = ['type' => 'site', 'audience' => 'signed_in', 'status' => 'draft', 'optional' => false, 'version' => 1];

    protected function casts(): array
    {
        return ['optional' => 'boolean', 'version' => 'integer'];
    }

    /** @return HasMany<PolicyAgreement, $this> */
    public function agreements(): HasMany
    {
        return $this->hasMany(PolicyAgreement::class, 'policy_id');
    }
}
