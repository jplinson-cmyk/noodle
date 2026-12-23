<?php

namespace App\Models;

use Database\Factories\LinkFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Unguarded]
class Link extends Model
{
    /** @use HasFactory<LinkFactory> */
    use HasFactory;

    protected $primaryKey = 'activity_id';

    public $incrementing = false;

    protected $attributes = ['display' => 'auto'];

    /** @return BelongsTo<Activity, $this> */
    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class);
    }

    /** The address for a frame. YouTube refuses its normal pages there, so those become its player. */
    public function embedUrl(): string
    {
        return preg_match('~^https?://(?:(?:www\.|m\.)?youtube\.com/(?:watch\?(?:[^#]*&)?v=|shorts/|live/)|youtu\.be/)([\w-]{11})~', $this->url, $found)
            ? "https://www.youtube-nocookie.com/embed/{$found[1]}"
            : $this->url;
    }
}
