<?php

namespace App\Forums;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Files\FileStore;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Forum;
use App\Models\Post;
use App\Models\User;
use App\Notifications\Forums\AnnouncementPosted;
use App\Notifications\Forums\PostPublished;
use App\Settings\Settings;
use App\Support\Markdown;
use App\Support\Preferences;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Validation\ValidationException;

/** The only writer of discussions and posts. Callers authorise first. */
final class Discussions
{
    /**
     * @param  array{is_pinned?: bool, display_from?: mixed, display_until?: mixed, group_id?: ?int, subscribe?: bool, mail_now?: bool, files?: list<UploadedFile>}  $options
     */
    public static function start(Activity $activity, User $author, string $title, string $body, array $options = []): Discussion
    {
        self::refuseWhenBlocked($activity, $author);

        $discussion = DB::transaction(function () use ($activity, $author, $title, $body, $options) {
            $discussion = new Discussion;
            $discussion->forceFill([
                ...Arr::only($options, ['is_pinned', 'display_from', 'display_until', 'group_id']),
                'activity_id' => $activity->id,
                'user_id' => $author->id,
                'title' => $title,
                'last_post_at' => now(),
            ])->save();
            $discussion->setRelation('activity', $activity);

            self::addPost($discussion, $author, ['body' => $body], $options);

            return $discussion;
        });

        self::afterPosting($discussion, $author, $options);

        // shortcut: queues one small job per person per channel, move to a single job for courses over about 1,000 people
        Notification::send(
            Subscriptions::audience($discussion)->whereKeyNot($author->id)->get(),
            $activity->forum->isAnnouncements()
                ? new AnnouncementPosted($discussion)
                : new PostPublished($discussion->openingPost()->firstOrFail(), $options['mail_now'] ?? false),
        );

        return $discussion;
    }

    /**
     * Without a parent the reply is to the opening post. A private one is for the author of the parent only.
     *
     * @param  array{subject?: ?string, private?: bool, subscribe?: bool, mail_now?: bool, files?: list<UploadedFile>}  $options
     */
    public static function reply(Discussion $discussion, User $author, string $body, ?Post $parent = null, array $options = []): Post
    {
        self::refuseWhenBlocked($discussion->activity, $author);
        $parent ??= $discussion->openingPost()->firstOrFail();
        $private = $options['private'] ?? false;

        $post = DB::transaction(function () use ($discussion, $author, $body, $parent, $private, $options) {
            $post = self::addPost($discussion, $author, [
                'body' => $body,
                'parent_id' => $parent->id,
                'subject' => $options['subject'] ?? null,
                'private_to_user_id' => $private ? $parent->user_id : null,
            ], $options);

            // A private reply must not show in the list, not even as a newer date.
            if (! $private) {
                $discussion->forceFill(['last_post_at' => now()])->save();
            }

            return $post;
        });

        self::afterPosting($discussion, $author, $options);

        Notification::send(
            $private
                ? User::whereKey($parent->user_id)->get()
                : Subscriptions::audience($discussion)->whereKeyNot($author->id)->get(),
            new PostPublished($post, $options['mail_now'] ?? false),
        );

        return $post;
    }

    /**
     * A new subject on the opening post renames the discussion.
     *
     * @param  list<UploadedFile>  $files  added to the ones already there
     */
    public static function edit(Post $post, string $body, ?string $subject = null, ?User $by = null, array $files = []): void
    {
        DB::transaction(function () use ($post, $body, $subject, $by, $files) {
            $by ??= $post->user;

            if ($subject !== null && $post->parent_id === null) {
                $post->discussion->forceFill(['title' => $subject])->save();
            }

            $post->forceFill([
                'body' => $body,
                'word_count' => self::words($body),
                'subject' => $post->parent_id === null ? null : ($subject ?? $post->subject),
            ]);
            $changed = $post->isDirty() || $post->discussion->wasChanged('title') || $files !== [];

            foreach ($files as $file) {
                FileStore::store($post, $file, 'content', $by);
            }

            if ($changed) {
                $post->forceFill(['edited_at' => now(), 'edited_by' => $by->is($post->user) ? null : $by->id])->save();
            }
        });
    }

    /** The post stays in the thread as a placeholder without its text. */
    public static function removePost(Post $post): void
    {
        DB::transaction(function () use ($post) {
            $activity = $post->discussion->activity;
            $post->delete();
            Audit::log('post.removed', $post, $activity->course, ['discussion_id' => $post->discussion_id]);
            self::recount($activity, $post->user);
        });
    }

    public static function remove(Discussion $discussion): void
    {
        self::refuseSingle($discussion);

        DB::transaction(function () use ($discussion) {
            $discussion->delete();
            self::recountAuthors($discussion, $discussion->activity);
            Audit::log('post.removed', $discussion->openingPost, $discussion->activity->course, [
                'discussion_id' => $discussion->id,
                'whole_discussion' => true,
            ]);
        });
    }

    public static function pin(Discussion $discussion, bool $pinned): void
    {
        $discussion->forceFill(['is_pinned' => $pinned])->save();
    }

    public static function lock(Discussion $discussion, bool $locked): void
    {
        $discussion->forceFill(['is_locked' => $locked, 'unlocked_at' => $locked ? null : now()])->save();
    }

    public static function star(Discussion $discussion, User $user, bool $starred): void
    {
        $starred ? $discussion->stars()->syncWithoutDetaching([$user->id]) : $discussion->stars()->detach($user);
    }

    /** The caller looks the other forum up in the same course. */
    public static function move(Discussion $discussion, Activity $forum): void
    {
        self::refuseSingle($discussion);
        $group = Groups::mode($forum) === 'none' ? null : $discussion->group_id;

        if ($forum->forum->type === ForumKind::EachUser && $forum->discussions()->where('user_id', $discussion->user_id)->exists()) {
            throw ValidationException::withMessages(['forum' => __(':name already has a discussion there, and each person can have one.', ['name' => $discussion->user->name])]);
        }

        if ($group !== null && ! Groups::in($forum)->contains($group)) {
            throw ValidationException::withMessages(['forum' => __('That forum does not use the group of this discussion.')]);
        }

        DB::transaction(function () use ($discussion, $forum, $group) {
            $from = $discussion->activity;
            $discussion->forceFill(['activity_id' => $forum->id, 'group_id' => $group])->save();
            $discussion->setRelation('activity', $forum);
            Audit::log('discussion.moved', $discussion, $forum->course, ['from' => $from->id, 'to' => $forum->id]);
            self::recountAuthors($discussion, $from);
            self::recountAuthors($discussion, $forum);
        });
    }

    /** A single simple discussion always has its one topic, named after the forum and opened by its description. */
    public static function keepSingle(Activity $activity, User $author): void
    {
        $body = $activity->intro ?: $activity->title;
        $discussion = $activity->discussions()->first();

        if ($discussion === null) {
            self::start($activity, $author, $activity->title, $body, ['subscribe' => false]);

            return;
        }

        self::edit($discussion->openingPost()->firstOrFail(), $body, $activity->title, $author);
    }

    /** In a Q and A forum a student first answers. Others' answers follow once their own can no longer be changed. */
    public static function mayReadReplies(Discussion $discussion, User $user): bool
    {
        return $discussion->activity->forum->type !== ForumKind::QandA
            || $user->canMark($discussion->activity->course)
            || self::answeredBy($user)->where('discussion_id', $discussion->id)->exists();
    }

    /** @return Builder<Post> this person's answers that they can no longer change */
    public static function answeredBy(User $user): Builder
    {
        return Post::query()->where('user_id', $user->id)->whereNotNull('parent_id')
            ->where('created_at', '<=', now()->subMinutes(self::editMinutes()));
    }

    public static function editMinutes(): int
    {
        return (int) Settings::get('post_edit_minutes');
    }

    /**
     * The forum's spam limit for this person. Null when it does not apply to them.
     *
     * @return array{posted: int, limit: int, warn: bool, blocked: bool}|null
     */
    public static function allowance(Activity $activity, User $user): ?array
    {
        $forum = $activity->forum;

        if (! $forum->block_period_days || ! $forum->block_threshold || $user->canMark($activity->course)) {
            return null;
        }

        $posted = self::postsBy($activity, $user)->withTrashed()
            ->where('created_at', '>=', now()->subDays($forum->block_period_days))->count();

        return [
            'posted' => $posted,
            'limit' => $forum->block_threshold,
            'warn' => $forum->warn_threshold > 0 && $posted >= $forum->warn_threshold,
            'blocked' => $posted >= $forum->block_threshold,
        ];
    }

    /** With no counters set, one post of any kind is enough. */
    public static function satisfies(Forum $forum, int $started, int $replied): bool
    {
        return $started + $replied >= max(1, $forum->completion_posts)
            && $started >= $forum->completion_discussions
            && $replied >= $forum->completion_replies;
    }

    /** @param  array<string, mixed>  $options */
    private static function afterPosting(Discussion $discussion, User $author, array $options): void
    {
        $activity = $discussion->activity;

        if (self::hasPostedEnough($activity, $author)) {
            Completion::record($activity, $author, 'submitted');
        }

        if (Subscriptions::canChoose($activity) && ($options['subscribe'] ?? Preferences::get($author, 'forum_auto_subscribe', true))) {
            Subscriptions::chooseDiscussion($discussion, $author, true);
        } elseif (Subscriptions::canChoose($activity) && isset($options['subscribe'])) {
            Subscriptions::chooseDiscussion($discussion, $author, false);
        }
    }

    /** The one topic of a single simple discussion belongs to the forum and goes with it. */
    private static function refuseSingle(Discussion $discussion): void
    {
        if ($discussion->activity->forum->type === ForumKind::Single) {
            throw new AuthorizationException;
        }
    }

    private static function recountAuthors(Discussion $discussion, Activity $activity): void
    {
        User::query()->whereIn('id', Post::query()->where('discussion_id', $discussion->id)->select('user_id'))->with('enrolments')
            ->each(fn (User $author) => self::recount($activity, $author));
    }

    /** After posts left or joined a forum: whether this person has posted enough, and their mark from ratings. */
    private static function recount(Activity $activity, User $author): void
    {
        if ($activity->completion_rule === CompletionRule::Submitted) {
            self::hasPostedEnough($activity, $author) ? Completion::record($activity, $author, 'submitted') : Completion::forget($activity, $author);
        }

        Ratings::recount($activity, $author);
    }

    private static function hasPostedEnough(Activity $activity, User $user): bool
    {
        $posts = self::postsBy($activity, $user);
        $replies = (clone $posts)->whereNotNull('parent_id')->count();

        return self::satisfies($activity->forum, $posts->count() - $replies, $replies);
    }

    /** @return Builder<Post> */
    private static function postsBy(Activity $activity, User $user): Builder
    {
        return Post::query()->where('user_id', $user->id)
            ->whereHas('discussion', fn ($discussion) => $discussion->where('activity_id', $activity->id));
    }

    private static function refuseWhenBlocked(Activity $activity, User $author): void
    {
        if (self::allowance($activity, $author)['blocked'] ?? false) {
            throw ValidationException::withMessages(['body' => __('You have reached the limit of :limit posts for now. Try again later.', [
                'limit' => $activity->forum->block_threshold,
            ])]);
        }
    }

    /**
     * @param  array<string, mixed>  $values
     * @param  array<string, mixed>  $options
     */
    private static function addPost(Discussion $discussion, User $author, array $values, array $options): Post
    {
        $post = new Post;
        $post->forceFill([
            ...$values,
            'discussion_id' => $discussion->id,
            'user_id' => $author->id,
            'word_count' => self::words($values['body']),
        ])->save();
        $post->setRelation('discussion', $discussion)->setRelation('user', $author);

        foreach ($options['files'] ?? [] as $file) {
            FileStore::store($post, $file, 'content', $author);
        }

        return $post;
    }

    private static function words(string $body): int
    {
        return (int) preg_match_all('/[\p{L}\p{N}][\p{L}\p{N}\'’-]*/u', strip_tags(Markdown::render($body)->toHtml()));
    }
}
