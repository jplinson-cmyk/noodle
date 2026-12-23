<?php

namespace App\Wiki;

use App\Audit\Audit;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\User;
use App\Models\WikiComment;
use App\Models\WikiPage;
use App\Models\WikiVersion;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/** The only writer of wiki pages, versions and comments. Callers authorise first. */
final class WikiPages
{
    /** While someone writes, others wait. The lock ends this long after their browser was last heard from. */
    public const LOCK_MINUTES = 3;

    public const TITLE_LENGTH = 200;

    /** How a title is compared: case and extra spaces do not make another page. Cut, because a small letter can take more room than its capital and remove() adds an id. */
    public static function key(string $title): string
    {
        return Str::substr(Str::lower(Str::squish($title)), 0, 220);
    }

    /** @return Builder<WikiPage> */
    public static function in(Activity $activity, string $space): Builder
    {
        return WikiPage::query()->where('activity_id', $activity->id)->where('space', $space);
    }

    public static function find(Activity $activity, string $space, string $title): ?WikiPage
    {
        return self::in($activity, $space)->where('title_key', self::key($title))->first();
    }

    /** Pages are named, not numbered, in addresses, so a link to a page still to be written is the same link afterwards. */
    public static function url(Activity $activity, string $space, string $title, string $tab = 'view'): string
    {
        return route('activities.show', [
            'activity' => $activity, 'space' => $space, 'title' => Str::squish($title), ...($tab === 'view' ? [] : ['tab' => $tab]),
        ]);
    }

    /** Takes or renews the lock. False when someone else is writing. */
    public static function lock(WikiPage $page, User $user, bool $force = false): bool
    {
        return WikiPage::whereKey($page->id)
            ->unless($force, fn (Builder $query) => $query->where(fn (Builder $free) => $free
                ->whereNull('locked_by')
                ->orWhere('locked_by', $user->id)
                ->orWhere('locked_at', '<=', now()->subMinutes(self::LOCK_MINUTES))))
            ->toBase()->update(['locked_by' => $user->id, 'locked_at' => now()]) === 1;
    }

    public static function unlock(WikiPage $page, User $user): void
    {
        WikiPage::whereKey($page->id)->where('locked_by', $user->id)->toBase()->update(['locked_by' => null, 'locked_at' => null]);
    }

    /**
     * Saves a new version, and the page itself when it is the first.
     *
     * @param  int  $base  number of the version the writer started from, 0 for a new page
     *
     * @throws ValidationException when someone else changed the page or is writing in it
     */
    public static function write(Activity $activity, string $space, string $title, string $body, User $by, int $base): WikiPage
    {
        try {
            return DB::transaction(function () use ($activity, $space, $title, $body, $by, $base) {
                $page = self::in($activity, $space)->where('title_key', self::key($title))->lockForUpdate()->first();
                $current = $page?->current;

                if (($current->number ?? 0) !== $base) {
                    self::conflict();
                }

                $page ??= WikiPage::create([
                    'activity_id' => $activity->id,
                    'space' => $space,
                    ...WikiSpaces::owner($space),
                    'title' => Str::squish($title),
                    'title_key' => self::key($title),
                ]);

                if (! self::lock($page, $by)) {
                    throw ValidationException::withMessages(['body' => __('Someone else is writing in this page now. Your text is still here: try again in a few minutes.')]);
                }

                self::unlock($page, $by);

                if ($current?->body !== $body) {
                    $page->versions()->create(['number' => $base + 1, 'user_id' => $by->id, 'body' => $body]);
                    Audit::log($base ? 'wiki.page_updated' : 'wiki.page_created', $page, $activity->course, ['title' => $page->title, 'version' => $base + 1]);
                }

                return $page->unsetRelation('current');
            });
        } catch (UniqueConstraintViolationException) {
            self::conflict(); // two people wrote the first version at the same moment
        }
    }

    /** One version goes for good. The page keeps at least one. */
    public static function deleteVersion(WikiPage $page, WikiVersion $version): void
    {
        DB::transaction(function () use ($page, $version) {
            WikiPage::whereKey($page->id)->lockForUpdate()->first();

            if ($page->versions()->count() < 2) {
                throw ValidationException::withMessages(['version' => __('This is the only version. Remove the page instead.')]);
            }

            $version->delete();
            Audit::log('wiki.version_deleted', $page, $page->activity->course, ['title' => $page->title, 'version' => $version->number]);
        });
    }

    /** The title becomes free for a new page. The line break cannot occur in a real title. */
    public static function remove(WikiPage $page): void
    {
        DB::transaction(function () use ($page) {
            $page->update(['title_key' => self::key($page->title)."\n{$page->id}", 'locked_by' => null, 'locked_at' => null]);
            $page->delete();
            Audit::log('wiki.page_removed', $page, $page->activity->course, ['title' => $page->title]);
        });
    }

    /** @throws ValidationException when a new page took the title meanwhile */
    public static function restore(WikiPage $page): void
    {
        if (self::find($page->activity, $page->space, $page->title)) {
            throw ValidationException::withMessages(['restore' => __('A page called ":title" exists already. Remove that one first.', ['title' => $page->title])]);
        }

        DB::transaction(function () use ($page) {
            $page->title_key = self::key($page->title);
            $page->restore();
            Audit::log('wiki.page_restored', $page, $page->activity->course, ['title' => $page->title]);
        });
    }

    public static function comment(WikiPage $page, User $by, string $body): WikiComment
    {
        return $page->comments()->create(['user_id' => $by->id, 'body' => $body]);
    }

    /** Everything people wrote in this activity, for "Reset course". */
    public static function clear(Activity $activity): void
    {
        DB::transaction(function () use ($activity) {
            foreach (WikiPage::withTrashed()->where('activity_id', $activity->id)->with('files')->lazyById() as $page) {
                $page->files->each(fn ($file) => FileStore::delete($file));
                $page->comments()->withTrashed()->forceDelete();
                $page->versions()->delete();
                $page->forceDelete();
            }
        });
    }

    private static function conflict(): never
    {
        throw ValidationException::withMessages(['body' => __('Someone saved this page while you were writing. Your text is still here. Open the page in another tab to see the newer text, copy over what you want to keep, then save again.')]);
    }
}
