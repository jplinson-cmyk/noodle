<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** Another word for the same entry. */
#[Unguarded]
class GlossaryAlias extends Model
{
    public $timestamps = false;
}
