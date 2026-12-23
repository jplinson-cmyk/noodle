<?php

namespace App\Lesson;

use App\Models\LessonPage;
use Illuminate\Support\Collection;

/** Finds the page a jump leads to. Null means the end of the lesson. */
final class Navigator
{
    /** @var list<LessonPage> */
    private array $pages;

    /** @var array<int, int> page id to place */
    private array $places;

    /**
     * @param  Collection<int, LessonPage>  $pages  in order
     * @param  list<int>  $seen  page ids this attempt has shown
     */
    public function __construct(Collection $pages, private array $seen)
    {
        $this->pages = $pages->values()->all();
        $this->places = array_flip(array_column($this->pages, 'id'));
    }

    public function first(): ?LessonPage
    {
        return $this->land($this->pages[0] ?? null);
    }

    public function follow(LessonPage $from, string|int $jump): ?LessonPage
    {
        return $this->land($this->step($from, $jump));
    }

    /** One jump, which may lead to a signpost. */
    private function step(LessonPage $from, string|int $jump): ?LessonPage
    {
        $at = $this->places[$from->id];
        $next = $this->pages[$at + 1] ?? null;

        if (is_numeric($jump)) {
            // A page that was deleted leads on instead of to a dead end.
            return isset($this->places[(int) $jump]) ? $this->pages[$this->places[(int) $jump]] : $next;
        }

        return match ($jump) {
            'this' => $from,
            'end' => null,
            'previous' => $this->before($at) ?? $from,
            'unseen' => $this->pick($at, unseenOnly: true),
            'random' => $this->pick($at, unseenOnly: false),
            default => $next,
        };
    }

    /** Signposts are never shown: go where they point. */
    private function land(?LessonPage $page): ?LessonPage
    {
        // Signposts can point at each other in a circle; that ends the lesson.
        for ($steps = 0; $page && in_array($page->type, Pages::SIGNPOSTS, true); $steps++) {
            if ($steps > count($this->pages)) {
                return null;
            }

            $jump = $page->answers[0]['jump'] ?? 'next';
            $page = $page->type === 'cluster'
                ? $this->pick($this->places[$page->id], unseenOnly: $jump !== 'random')
                : $this->step($page, $jump === 'this' ? 'next' : $jump);
        }

        return $page;
    }

    private function before(int $at): ?LessonPage
    {
        for ($i = $at - 1; $i >= 0; $i--) {
            if (! in_array($this->pages[$i]->type, Pages::SIGNPOSTS, true)) {
                return $this->pages[$i];
            }
        }

        return null;
    }

    /** A question from the cluster or branch around this place, or the page after it when none is left. */
    private function pick(int $at, bool $unseenOnly): ?LessonPage
    {
        [$from, $to] = $this->around($at);
        $questions = array_filter(
            array_slice($this->pages, $from, $to - $from),
            fn (LessonPage $page) => $page->isQuestion() && $page->id !== $this->pages[$at]->id
                && ! ($unseenOnly && in_array($page->id, $this->seen, true)),
        );

        if ($questions !== []) {
            return $questions[array_rand($questions)];
        }

        // Past the end of a cluster; an end of branch still says where to go.
        return $this->pages[($this->pages[$to]->type ?? null) === 'end_of_cluster' ? $to + 1 : $to] ?? null;
    }

    /** @return array{0: int, 1: int} the first place inside and the first place after */
    private function around(int $at): array
    {
        $count = count($this->pages);
        $end = function (int $from, array $types) use ($count): int {
            while ($from < $count && ! in_array($this->pages[$from]->type, $types, true)) {
                $from++;
            }

            return $from;
        };

        for ($i = $at; $i >= 0 && ! ($this->pages[$i]->type === 'end_of_cluster' && $i < $at); $i--) {
            if ($this->pages[$i]->type === 'cluster') {
                return [$i + 1, $end($at + 1, ['end_of_cluster'])];
            }
        }

        for ($i = $at; $i >= 0 && ! ($this->pages[$i]->type === 'end_of_branch' && $i < $at); $i--) {
            if ($this->pages[$i]->type === 'content') {
                return [$i + 1, $end($at + 1, ['content', 'end_of_branch'])];
            }
        }

        return [0, $count];
    }
}
