<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\MassPrunable;
use Illuminate\Database\Eloquent\Model;

/** One run of a scheduled task. ok is null while it runs. Written by App\Modules\AdminCourses\ScheduledTasks. */
#[Unguarded]
class ScheduledRun extends Model
{
    use MassPrunable;

    public $timestamps = false;

    protected function casts(): array
    {
        return ['started_at' => 'datetime', 'finished_at' => 'datetime', 'ok' => 'boolean'];
    }

    /**
     * Some tasks run every minute, so old runs go after a week.
     *
     * @return Builder<self>
     */
    public function prunable(): Builder
    {
        return self::query()->where('started_at', '<', now()->subWeek());
    }
}
