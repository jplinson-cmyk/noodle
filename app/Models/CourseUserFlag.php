<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;

/** What one person set or did in one course: starred, removed from view, last visit. */
#[Unguarded]
class CourseUserFlag extends Model
{
    protected function casts(): array
    {
        return ['starred' => 'boolean', 'hidden' => 'boolean', 'last_accessed_at' => 'datetime'];
    }
}
