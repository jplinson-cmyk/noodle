<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One person's answer to one profile field. No row means no answer; a ticked box holds "1". */
#[Unguarded]
class ProfileValue extends Model
{
    /** @return BelongsTo<ProfileField, $this> */
    public function field(): BelongsTo
    {
        return $this->belongsTo(ProfileField::class, 'profile_field_id');
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
