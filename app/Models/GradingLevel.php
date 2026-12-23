<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

#[Unguarded]
class GradingLevel extends Model
{
    public $timestamps = false;

    protected function casts(): array
    {
        return ['points' => 'decimal:2'];
    }
}
