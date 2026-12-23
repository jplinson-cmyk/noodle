<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** One row of a course's own grade letters. Without a course it is the site default. */
#[Unguarded]
class GradeLetter extends Model
{
    protected function casts(): array
    {
        return ['lower_percent' => 'decimal:2'];
    }
}
