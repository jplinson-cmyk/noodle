<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

#[Unguarded]
class GlossaryEntry extends Model
{
    use SoftDeletes;

    protected function casts(): array
    {
        return [
            'is_approved' => 'boolean',
            'is_linked' => 'boolean',
            'is_case_sensitive' => 'boolean',
            'is_whole_word' => 'boolean',
        ];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return HasMany<GlossaryAlias, $this> */
    public function aliases(): HasMany
    {
        return $this->hasMany(GlossaryAlias::class)->orderBy('id');
    }

    /** @return BelongsToMany<GlossaryCategory, $this> */
    public function categories(): BelongsToMany
    {
        return $this->belongsToMany(GlossaryCategory::class, 'glossary_category_entry')->orderBy('name');
    }

    /** @return HasMany<GlossaryComment, $this> */
    public function comments(): HasMany
    {
        return $this->hasMany(GlossaryComment::class)->orderBy('id');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
