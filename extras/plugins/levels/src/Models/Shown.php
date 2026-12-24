<?php

namespace Addons\Levels\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** A row means: this student wants to be in the ranking of this course. */
#[Unguarded]
class Shown extends Model
{
    protected $table = 'levels_shown';

    public $timestamps = false;
}
