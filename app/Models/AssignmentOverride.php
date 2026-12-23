<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** Other dates or attempts for one person or one group. An empty field keeps the assignment's own value. */
#[Unguarded]
class AssignmentOverride extends Model
{
    protected function casts(): array
    {
        return ['opens_at' => 'datetime', 'due_at' => 'datetime', 'closes_at' => 'datetime'];
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }
}
