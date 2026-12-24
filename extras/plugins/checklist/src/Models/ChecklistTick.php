<?php

namespace Addons\Checklist\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/** One item for one person: when the student ticked it, and when a teacher did. Written only by Addons\Checklist\Checklists. */
#[Unguarded]
class ChecklistTick extends Model
{
    protected $table = 'checklist_ticks';

    public $timestamps = false;

    protected function casts(): array
    {
        return ['by_student' => 'datetime', 'by_teacher' => 'datetime'];
    }

    /** @return BelongsTo<ChecklistItem, $this> */
    public function item(): BelongsTo
    {
        return $this->belongsTo(ChecklistItem::class, 'checklist_item_id');
    }

    /** @return BelongsTo<User, $this> */
    public function teacher(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
