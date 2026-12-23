<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** Read and written through App\Support\Preferences. */
#[Unguarded]
class UserPreference extends Model
{
    protected function casts(): array
    {
        return ['value' => 'json'];
    }
}
