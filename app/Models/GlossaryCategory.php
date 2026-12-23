<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;

#[Unguarded]
class GlossaryCategory extends Model
{
    /** @return BelongsToMany<GlossaryEntry, $this> */
    public function entries(): BelongsToMany
    {
        return $this->belongsToMany(GlossaryEntry::class, 'glossary_category_entry');
    }
}
