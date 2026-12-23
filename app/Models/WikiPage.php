<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

/** Written only by App\Wiki\WikiPages. The text is the version with the highest number. */
#[Unguarded]
class WikiPage extends Model
{
    use SoftDeletes;

    protected function casts(): array
    {
        return ['locked_at' => 'datetime'];
    }

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /**
     * Whose own wiki this page is in. Null in a shared wiki.
     *
     * @return BelongsTo<User, $this>
     */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** @return BelongsTo<User, $this> */
    public function locker(): BelongsTo
    {
        return $this->belongsTo(User::class, 'locked_by');
    }

    /** @return HasMany<WikiVersion, $this> */
    public function versions(): HasMany
    {
        return $this->hasMany(WikiVersion::class);
    }

    /** @return HasOne<WikiVersion, $this> */
    public function current(): HasOne
    {
        return $this->hasOne(WikiVersion::class)->ofMany('number', 'max');
    }

    /** @return HasMany<WikiComment, $this> */
    public function comments(): HasMany
    {
        return $this->hasMany(WikiComment::class)->orderBy('id');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('name');
    }
}
