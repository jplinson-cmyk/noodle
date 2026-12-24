<?php

namespace Addons\Attendance\Models;

use Addons\Attendance\Status;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** How one student was marked in one session. Change it through Addons\Attendance\Attendance. */
#[Unguarded]
class Mark extends Model
{
    protected $table = 'attendance_marks';

    protected function casts(): array
    {
        return [
            'status' => Status::class,
            'by_code' => 'boolean',
        ];
    }

    /** @return BelongsTo<Session, $this> */
    public function session(): BelongsTo
    {
        return $this->belongsTo(Session::class, 'attendance_session_id');
    }
}
