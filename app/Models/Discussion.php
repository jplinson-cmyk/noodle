<?php

namespace App\Models;

use App\Groups\Groups;
use Database\Factories\DiscussionFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

#[Unguarded]
class Discussion extends Model
{
    /** @use HasFactory<DiscussionFactory> */
    use HasFactory, SoftDeletes;

    protected $attributes = ['is_pinned' => false, 'is_locked' => false];

    protected function casts(): array
    {
        return [
            'is_pinned' => 'boolean',
            'is_locked' => 'boolean',
            'last_post_at' => 'datetime',
            'unlocked_at' => 'datetime',
            'display_from' => 'datetime',
            'display_until' => 'datetime',
        ];
    }

    /**
     * The list form of DiscussionPolicy@view, for someone who may already see the forum.
     *
     * @param  Builder<self>  $query
     */
    public function scopeListedFor(Builder $query, User $user, Activity $activity): void
    {
        $groups = Groups::visibleTo($user, $activity);

        $query->where('discussions.activity_id', $activity->id)
            ->when($groups !== null, fn (Builder $q) => $q->where(fn (Builder $either) => $either
                ->whereNull('group_id')->orWhereIn('group_id', $groups->modelKeys())))
            ->when(! $user->canMark($activity->course), fn (Builder $q) => $q->where(fn (Builder $either) => $either
                ->where('discussions.user_id', $user->id)
                ->orWhere(fn (Builder $shown) => $shown
                    ->where(fn (Builder $from) => $from->whereNull('display_from')->orWhere('display_from', '<=', now()))
                    ->where(fn (Builder $until) => $until->whereNull('display_until')->orWhere('display_until', '>=', now())))));
    }

    /** Locked by hand, or quiet for longer than the forum allows. Reopening starts the quiet time again. */
    public function isLocked(): bool
    {
        $days = $this->activity?->forum?->lock_after_days;

        return $this->is_locked
            || ($days && $this->last_post_at->max($this->unlocked_at ?? $this->last_post_at)->lt(now()->subDays($days)));
    }

    public function isShownNow(): bool
    {
        return ! $this->display_from?->isFuture() && ! $this->display_until?->isPast();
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

    /** @return BelongsTo<Group, $this> */
    public function group(): BelongsTo
    {
        return $this->belongsTo(Group::class);
    }

    /** @return BelongsToMany<User, $this> */
    public function stars(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'discussion_stars')->withTimestamps();
    }

    /**
     * The newest post in the open: private replies stay out of lists.
     *
     * @return HasOne<Post, $this>
     */
    public function lastPost(): HasOne
    {
        return $this->hasOne(Post::class)->ofMany(['id' => 'max'], fn (Builder $post) => $post->whereNull('private_to_user_id'));
    }

    /** @return HasOne<Post, $this> */
    public function openingPost(): HasOne
    {
        return $this->hasOne(Post::class)->withTrashed()->whereNull('parent_id');
    }

    /**
     * Oldest first, so the opening post is the first one.
     *
     * @return HasMany<Post, $this>
     */
    public function posts(): HasMany
    {
        return $this->hasMany(Post::class)->orderBy('created_at')->orderBy('id');
    }
}
