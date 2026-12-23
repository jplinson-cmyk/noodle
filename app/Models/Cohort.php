<?php

namespace App\Models;

use Database\Factories\CohortFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

/** A named set of people across the whole site, such as a year group. Write through App\Accounts\Cohorts. */
#[Unguarded]
class Cohort extends Model
{
    /** @use HasFactory<CohortFactory> */
    use HasFactory;

    protected $attributes = ['visible' => true];

    protected function casts(): array
    {
        return ['visible' => 'boolean'];
    }

    /** @return BelongsToMany<User, $this> */
    public function members(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'cohort_members')->withPivot('added_by', 'created_at');
    }
}
