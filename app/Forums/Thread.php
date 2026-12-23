<?php

namespace App\Forums;

use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Collection;

/**
 * The posts of one discussion that one person may read, in the order they chose. The opening post is
 * on every page. Flat pages count posts; the others count replies to the opening post, with everything under them.
 */
final class Thread
{
    public const PER_PAGE = 25;

    public const MODES = ['flat-oldest', 'flat-newest', 'threaded', 'nested'];

    /** Deeper replies stay at this indent. */
    private const MAX_DEPTH = 4;

    /** @var list<list<array{int, int}>> post id and depth, one list for each unit a page counts */
    private array $units = [];

    private ?int $opening = null;

    /** @var array<int, list<int>> */
    private array $children = [];

    public function __construct(Discussion $discussion, User $user, string $mode)
    {
        $rows = Post::withTrashed()
            ->where('discussion_id', $discussion->id)
            ->readableBy($user, $discussion->activity)
            ->orderBy('created_at')->orderBy('id')
            ->toBase()->get(['id', 'parent_id']);

        $this->opening = $rows->firstWhere('parent_id', null)?->id;
        $replies = $rows->where('id', '!==', $this->opening)->values();

        if (str_starts_with($mode, 'flat')) {
            $ids = $replies->pluck('id');
            $this->units = ($mode === 'flat-newest' ? $ids->reverse()->values() : $ids)->map(fn (int $id) => [[$id, 1]])->all();

            return;
        }

        $known = $rows->pluck('id')->flip();

        foreach ($replies as $reply) {
            $this->children[$known->has($reply->parent_id) ? $reply->parent_id : $this->opening][] = $reply->id;
        }

        foreach ($this->children[$this->opening] ?? [] as $id) {
            $this->units[] = $this->branch($id, 1);
        }
    }

    /** @return LengthAwarePaginator<int, Post> each post has a depth attribute, 0 for the opening post */
    public function page(int $page): LengthAwarePaginator
    {
        $rows = collect($this->units)->forPage($page, self::PER_PAGE)->flatten(1)
            ->when($this->opening, fn (Collection $rows) => $rows->prepend([$this->opening, 0]));

        $posts = Post::withTrashed()
            ->with(['user', 'files', 'privateTo:id,name', 'editor:id,name', 'raters:id'])
            ->findMany($rows->pluck(0))->keyBy('id');

        return new LengthAwarePaginator(
            $rows->map(fn (array $row) => $posts[$row[0]]->setAttribute('depth', $row[1]))->values(),
            count($this->units),
            self::PER_PAGE,
            $page,
        );
    }

    /** Null when this person may not read the post, or it is not in this discussion. */
    public function pageOf(int $postId): ?int
    {
        if ($postId === $this->opening) {
            return 1;
        }

        foreach ($this->units as $index => $unit) {
            if (in_array($postId, array_column($unit, 0), true)) {
                return intdiv($index, self::PER_PAGE) + 1;
            }
        }

        return null;
    }

    /** @return list<array{int, int}> */
    private function branch(int $id, int $depth): array
    {
        // A loop with its own stack, because a long chain of replies could go deeper than PHP calls may.
        $rows = [];
        $stack = [[$id, $depth]];

        while ([$current, $level] = array_pop($stack)) {
            $rows[] = [$current, min($level, self::MAX_DEPTH)];

            foreach (array_reverse($this->children[$current] ?? []) as $child) {
                $stack[] = [$child, $level + 1];
            }
        }

        return $rows;
    }
}
