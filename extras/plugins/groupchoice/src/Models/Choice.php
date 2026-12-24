<?php

namespace Addons\Groupchoice\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The settings of one activity. shows is counts or names. */
#[Unguarded]
class Choice extends Model
{
    protected $table = 'groupchoice_choices';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'may_change' => true,
        'shows' => 'counts',
    ];

    protected function casts(): array
    {
        return ['may_change' => 'boolean'];
    }
}
