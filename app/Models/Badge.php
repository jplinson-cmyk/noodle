<?php

namespace App\Models;

use Database\Factories\BadgeFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphOne;

/**
 * status is draft, active or inactive. criteria holds any of: manual (bool), course (bool: finish the course),
 * activities (ids), all (bool: every activity, not just one).
 */
#[Unguarded]
class Badge extends Model
{
    /** @use HasFactory<BadgeFactory> */
    use HasFactory;

    protected $attributes = ['status' => 'draft'];

    protected function casts(): array
    {
        return ['criteria' => 'array', 'tags' => 'array'];
    }

    /** @return BelongsTo<Course, $this> */
    public function course(): BelongsTo
    {
        return $this->belongsTo(Course::class);
    }

    /** @return HasMany<BadgeAward, $this> */
    public function awards(): HasMany
    {
        return $this->hasMany(BadgeAward::class);
    }

    /** @return MorphOne<File, $this> */
    public function image(): MorphOne
    {
        return $this->morphOne(File::class, 'attachable')->where('collection', 'badge');
    }
}
