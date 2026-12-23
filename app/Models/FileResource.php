<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** How a file activity shows its file. Without a row the defaults below apply. */
#[Unguarded]
class FileResource extends Model
{
    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['display' => 'auto', 'show_size' => false, 'show_type' => false, 'show_date' => false];

    protected function casts(): array
    {
        return ['show_size' => 'boolean', 'show_type' => 'boolean', 'show_date' => 'boolean'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }
}
