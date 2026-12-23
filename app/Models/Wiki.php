<?php

namespace App\Models;

use Database\Factories\WikiFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

#[Unguarded]
class Wiki extends Model
{
    /** @use HasFactory<WikiFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['mode' => 'collaborative'];

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** @return HasMany<WikiPage, $this> */
    public function pages(): HasMany
    {
        return $this->hasMany(WikiPage::class, 'activity_id');
    }
}
