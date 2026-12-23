<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Glossary extends Model
{
    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected function casts(): array
    {
        return [
            'approves_by_default' => 'boolean',
            'always_editable' => 'boolean',
            'allows_duplicates' => 'boolean',
            'allows_comments' => 'boolean',
            'auto_links' => 'boolean',
            'shows_alphabet' => 'boolean',
            'shows_all' => 'boolean',
            'shows_special' => 'boolean',
            'allows_print' => 'boolean',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<GlossaryEntry, $this> */
    public function entries(): HasMany
    {
        return $this->hasMany(GlossaryEntry::class, 'activity_id');
    }

    /** @return HasMany<GlossaryCategory, $this> */
    public function categories(): HasMany
    {
        return $this->hasMany(GlossaryCategory::class, 'activity_id')->orderBy('name');
    }
}
