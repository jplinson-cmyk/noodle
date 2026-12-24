<?php

namespace Addons\Levels\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** An activity that gives another number of points than the rest of its course. */
#[Unguarded]
class ActivityPoints extends Model
{
    protected $table = 'levels_activities';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    public $timestamps = false;

    protected function casts(): array
    {
        return ['points' => 'integer'];
    }
}
