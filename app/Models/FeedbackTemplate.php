<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** Saved survey questions. course_id is null when every course may use them. */
#[Unguarded]
class FeedbackTemplate extends Model
{
    protected function casts(): array
    {
        return ['items' => 'array'];
    }
}
