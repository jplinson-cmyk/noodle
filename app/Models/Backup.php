<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One backup file of a course. status is queued, running, done or failed; options is
 * {people: bool, files: bool, grades: bool}.
 * created_by is null for an automatic one. Write only through App\Backups\Backups.
 */
#[Unguarded]
#[Hidden(['path'])]
class Backup extends Model
{
    public const UPDATED_AT = null;

    public const array UNFINISHED = ['queued', 'running'];

    protected $attributes = ['status' => 'queued'];

    protected function casts(): array
    {
        return ['options' => 'array', 'finished_at' => 'datetime'];
    }

    public function hasPeople(): bool
    {
        return (bool) ($this->options['people'] ?? false);
    }

    /** Backups from before the choice existed have the marks in them. */
    public function hasGrades(): bool
    {
        return $this->hasPeople() && ($this->options['grades'] ?? true);
    }

    /** Null while there is no file. */
    public function sizeLabel(): ?string
    {
        return match (true) {
            $this->size === null => null,
            $this->size >= 1048576 => round($this->size / 1048576, 1).' MB',
            default => max(1, round($this->size / 1024)).' KB',
        };
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class)->withTrashed();
    }

    /** @return BelongsTo<User, $this> */
    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}
