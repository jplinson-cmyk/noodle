<?php

namespace Addons\Appointments\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One place at one time, taken by one student. attended stays empty until staff say so. */
#[Unguarded]
class Booking extends Model
{
    protected $table = 'appointments_bookings';

    protected function casts(): array
    {
        return ['attended' => 'boolean', 'reminded_at' => 'datetime'];
    }

    /** @return BelongsTo<Slot, $this> */
    public function slot(): BelongsTo
    {
        return $this->belongsTo(Slot::class, 'appointments_slot_id');
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
