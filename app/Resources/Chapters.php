<?php

namespace App\Resources;

use App\Files\FileStore;
use App\Models\Book;
use App\Models\BookChapter;
use App\Models\File;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The order, numbers and removal of the chapters of a book.
 *
 * Chapters are one flat list. A subchapter belongs to the nearest chapter above it, so the first is never one.
 */
final class Chapters
{
    /**
     * The table of contents. Students get no hidden chapters, and a hidden chapter hides its subchapters.
     *
     * @return Collection<int, array{chapter: BookChapter, number: string|null, hidden: bool}> keyed by chapter id; hidden ones have no number
     */
    public static function outline(Book $book, bool $staff, bool $withText = false): Collection
    {
        $hiddenAbove = false;
        $main = $sub = 0;

        return $book->chapters()
            ->when(! $withText, fn ($query) => $query->select('id', 'activity_id', 'title', 'position', 'is_subchapter', 'is_hidden'))
            ->get()
            ->map(function (BookChapter $chapter) use (&$hiddenAbove, &$main, &$sub) {
                if (! $chapter->is_subchapter) {
                    $hiddenAbove = $chapter->is_hidden;
                }

                $hidden = $hiddenAbove || $chapter->is_hidden;

                if (! $hidden) {
                    [$main, $sub] = $chapter->is_subchapter ? [$main, $sub + 1] : [$main + 1, 0];
                }

                return [
                    'chapter' => $chapter,
                    'number' => $hidden ? null : ($chapter->is_subchapter ? "{$main}.{$sub}" : (string) $main),
                    'hidden' => $hidden,
                ];
            })
            ->filter(fn (array $row) => $staff || ! $row['hidden'])
            ->keyBy(fn (array $row) => $row['chapter']->id);
    }

    /** After $after, or at the end. A new main chapter goes below the subchapters already there. */
    public static function add(Book $book, ?BookChapter $after, string $title, bool $isSubchapter): BookChapter
    {
        return DB::transaction(function () use ($book, $after, $title, $isSubchapter) {
            $chapters = $book->chapters()->get(['id', 'is_subchapter']);
            $at = $chapters->count();

            if ($after) {
                $at = $chapters->search(fn (BookChapter $chapter) => $chapter->id === $after->id) + 1;

                while (! $isSubchapter && $chapters->get($at)?->is_subchapter) {
                    $at++;
                }
            }

            $new = $book->chapters()->create([
                'title' => $title,
                'body' => '',
                'position' => $chapters->count(),
                'is_subchapter' => $isSubchapter && $at > 0,
            ]);

            $ids = $chapters->pluck('id')->all();
            array_splice($ids, $at, 0, [$new->id]);
            self::renumber($ids);

            return $new->refresh();
        });
    }

    /** $step is -1 (up) or 1 (down). A chapter takes its subchapters along; a subchapter can pass into the next chapter. */
    public static function move(BookChapter $chapter, int $step): void
    {
        DB::transaction(function () use ($chapter, $step) {
            $all = self::siblings($chapter);

            $blocks = $chapter->is_subchapter
                ? $all->map(fn (BookChapter $one) => collect([$one]))
                : $all->chunkWhile(fn (BookChapter $one) => $one->is_subchapter);

            $blocks = $blocks->values()->all();
            $from = collect($blocks)->search(fn (Collection $block) => $block->contains('id', $chapter->id));

            if (! isset($blocks[$from + $step])) {
                return;
            }

            [$blocks[$from], $blocks[$from + $step]] = [$blocks[$from + $step], $blocks[$from]];
            $moved = collect($blocks)->flatten(1);

            if (! $moved->first()->is_subchapter) {
                self::renumber($moved->pluck('id')->all());
            }
        });
    }

    /** With its subchapters and pictures, for good. */
    public static function delete(BookChapter $chapter): void
    {
        DB::transaction(function () use ($chapter) {
            $doomed = collect([$chapter]);

            if (! $chapter->is_subchapter) {
                $doomed = $doomed->concat(self::siblings($chapter)
                    ->skipUntil(fn (BookChapter $one) => $one->id === $chapter->id)->skip(1)
                    ->takeWhile(fn (BookChapter $one) => $one->is_subchapter));
            }

            $doomed->each(function (BookChapter $one) {
                $one->files()->get()->each(fn (File $file) => FileStore::delete($file));
                $one->delete();
            });
        });
    }

    /** @return Collection<int, BookChapter> */
    private static function siblings(BookChapter $chapter): Collection
    {
        return BookChapter::where('activity_id', $chapter->activity_id)
            ->orderBy('position')->orderBy('id')->get(['id', 'activity_id', 'is_subchapter'])->toBase();
    }

    /** @param  list<int>  $ids */
    private static function renumber(array $ids): void
    {
        foreach ($ids as $position => $id) {
            BookChapter::whereKey($id)->where('position', '!=', $position)->update(['position' => $position]);
        }
    }
}
