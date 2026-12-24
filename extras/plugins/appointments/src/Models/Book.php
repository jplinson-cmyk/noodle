<?php

namespace Addons\Appointments\Models;

use App\Models\Activity;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** The settings of one activity. */
#[Unguarded]
class Book extends Model
{
    protected $table = 'appointments_books';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = [
        'max_bookings' => 1,
        'cancel_hours' => 24,
        'shows_names' => false,
    ];

    protected function casts(): array
    {
        return ['shows_names' => 'boolean'];
    }

    /** An activity that came back from "Deleted items" may have no row. */
    public static function of(Activity $activity): self
    {
        return self::firstOrNew(['activity_id' => $activity->id]);
    }
}
