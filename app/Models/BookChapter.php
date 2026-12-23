<?php

namespace App\Models;

use Database\Factories\BookChapterFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\MorphMany;

/** Change the order, visibility and depth only through App\Resources\Chapters. */
#[Unguarded]
class BookChapter extends Model
{
    /** @use HasFactory<BookChapterFactory> */
    use HasFactory;

    protected $attributes = ['is_subchapter' => false, 'is_hidden' => false];

    protected function casts(): array
    {
        return ['is_subchapter' => 'boolean', 'is_hidden' => 'boolean'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
