<?php

namespace Addons\Studytime\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The minutes of one person in one course on one day. The day stays text, Y-m-d: it is a day in the time zone of the site, not a moment. */
#[Unguarded]
class Day extends Model
{
    protected $table = 'studytime_days';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['minutes' => 'integer'];
    }
}
