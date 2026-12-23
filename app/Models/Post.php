<?php

namespace App\Models;

use App\Forums\Discussions;
use App\Forums\ForumKind;
use Database\Factories\PostFactory;
use Illuminate\Database\Eloquent\Attributes\Unguarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\MorphMany;
use Illuminate\Database\Eloquent\SoftDeletes;

#[Unguarded]
class Post extends Model
{
    /** @use HasFactory<PostFactory> */
    use HasFactory, SoftDeletes;

    protected function casts(): array
    {
        return ['edited_at' => 'datetime'];
    }

    /** @return BelongsTo<Discussion, $this> */
    public function discussion(): BelongsTo
    {
        return $this->belongsTo(Discussion::class);
    }

    /** @return BelongsTo<User, $this> */
    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    /** The opening post is headed by its discussion's title. */
    public function heading(): string
    {
        return $this->subject ?? ($this->parent_id === null
            ? $this->discussion->title
            : __('Re: :title', ['title' => $this->discussion->title]));
    }

    /**
     * The one person, besides its author and staff, who may read a private reply.
     *
     * @return BelongsTo<User, $this>
     */
    public function privateTo(): BelongsTo
    {
        return $this->belongsTo(User::class, 'private_to_user_id');
    }

    /**
     * Set when someone other than the author made the last change.
     *
     * @return BelongsTo<User, $this>
     */
    public function editor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'edited_by');
    }

    /**
     * The list form of PostPolicy@view, inside discussions this person may open: leaves out private replies between
     * other people and, in a Q and A forum, answers this person may not see yet.
     *
     * @param  Builder<self>  $query
     */
    public function scopeReadableBy(Builder $query, User $user, Activity $activity): void
    {
        if ($user->canMark($activity->course)) {
            return;
        }

        $query->where(fn (Builder $either) => $either
            ->whereNull('posts.private_to_user_id')
            ->orWhere('posts.private_to_user_id', $user->id)
            ->orWhere('posts.user_id', $user->id))
            ->when($activity->forum->type === ForumKind::QandA, fn (Builder $answers) => $answers->where(fn (Builder $either) => $either
                ->whereNull('posts.parent_id')
                ->orWhere('posts.user_id', $user->id)
                ->orWhere('posts.private_to_user_id', $user->id)
                ->orWhereIn('posts.discussion_id', Discussions::answeredBy($user)->select('discussion_id'))));
    }

    /** @return BelongsToMany<User, $this> */
    public function raters(): BelongsToMany
    {
        return $this->belongsToMany(User::class, 'post_ratings')->withPivot('rating')->withTimestamps();
    }

    /** @return BelongsTo<self, $this> */
    public function parent(): BelongsTo
    {
        return $this->belongsTo(self::class, 'parent_id');
    }

    /** @return HasMany<self, $this> */
    public function replies(): HasMany
    {
        return $this->hasMany(self::class, 'parent_id')->orderBy('created_at')->orderBy('id');
    }

    /** @return MorphMany<File, $this> */
    public function files(): MorphMany
    {
        return $this->morphMany(File::class, 'attachable')->orderBy('id');
    }
}
