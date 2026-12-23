<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/** One entry in a Database activity. Written only by App\Records\Records. */
#[Unguarded]
class Record extends Model
{
    use SoftDeletes;

    protected $attributes = ['is_approved' => false];

    protected function casts(): array
    {
        return ['is_approved' => 'boolean'];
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

    /** @return HasMany<RecordValue, $this> */
    public function values(): HasMany
    {
        return $this->hasMany(RecordValue::class);
    }

    /** @return HasMany<RecordComment, $this> */
    public function comments(): HasMany
    {
        return $this->hasMany(RecordComment::class)->orderBy('id');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
