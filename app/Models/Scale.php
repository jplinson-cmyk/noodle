<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** An ordered list of words, lowest first. Without a course it is for the whole site. */
#[Unguarded]
class Scale extends Model
{
    use SoftDeletes;

    protected function casts(): array
    {
        return ['words' => 'array'];
    }

    public function inUse(): bool
    {
        return GradeItem::withTrashed()->where('scale_id', $this->id)->exists()
            || Outcome::where('scale_id', $this->id)->exists();
    }

    /**
     * The scales a course may use: its own and the site's.
     *
     * @param  Builder<self>  $query
     */
    public function scopeFor(Builder $query, Course $course): void
    {
        $query->where(fn (Builder $q) => $q->whereNull('course_id')->orWhere('course_id', $course->id))->orderBy('name')->orderBy('id');
    }
}
