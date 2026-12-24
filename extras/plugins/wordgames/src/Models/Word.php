<?php

namespace Addons\Wordgames\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** A word of the teacher's list, with its clue. */
#[Unguarded]
class Word extends Model
{
    protected $table = 'wordgames_words';

    public $timestamps = false;
}
