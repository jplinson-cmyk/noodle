<?php

namespace Addons\Checklist\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** who_ticks is student, teacher or both. With both, the tick of the teacher is the one that counts. */
#[Unguarded]
class Checklist extends Model
{
    protected $table = 'checklist_lists';

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['who_ticks' => 'student'];

    /** The column of ChecklistTick that makes an item done. */
    public function counts(): string
    {
        return $this->who_ticks === 'student' ? 'by_student' : 'by_teacher';
    }

    /** @param  string  $column  by_student or by_teacher */
    public function takes(string $column): bool
    {
        return $this->who_ticks === 'both' || $column === $this->counts();
    }
}
