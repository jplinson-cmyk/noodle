<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

/** An outside website that courses can open as an activity. course_id is null when every course may use it. */
#[Unguarded]
#[Hidden(['secret'])]
class LtiTool extends Model
{
    use SoftDeletes;

    protected $attributes = ['is_enabled' => true, 'version' => '1.3', 'container' => 'embed'];

    protected function casts(): array
    {
        return [
            'secret' => 'encrypted',
            'redirect_urls' => 'array',
            'shares_name' => 'boolean',
            'shares_email' => 'boolean',
            'accepts_grades' => 'boolean',
            'is_enabled' => 'boolean',
        ];
    }

    /** @param  Builder<self>  $query */
    public function scopeUsableIn(Builder $query, Course $course): void
    {
        $query->where('is_enabled', true)
            ->where(fn (Builder $either) => $either->whereNull('course_id')->orWhere('course_id', $course->id));
    }
}
