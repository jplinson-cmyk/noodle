<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** A frequently used comment of a marking guide. */
#[Unguarded]
class GradingComment extends Model
{
    public $timestamps = false;
}
