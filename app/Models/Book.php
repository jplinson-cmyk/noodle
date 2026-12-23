<?php

namespace App\Models;

use Database\Factories\BookFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Book extends Model
{
    /** @use HasFactory<BookFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['numbering' => 'numbers', 'custom_titles' => false];

    protected function casts(): array
    {
        return ['custom_titles' => 'boolean'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<BookChapter, $this> */
    public function chapters(): HasMany
    {
        return $this->hasMany(BookChapter::class, 'activity_id')->orderBy('position')->orderBy('id');
    }
}
