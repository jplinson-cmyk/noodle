<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** What one piece of work got for one criterion. Never show it to a student before the mark is released. */
#[Unguarded]
class GradingResult extends Model
{
    protected function casts(): array
    {
        return ['points' => 'decimal:2'];
    }
}
