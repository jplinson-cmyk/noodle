<?php

namespace App\Livewire\Forums;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Post;
use App\Support\Markdown;
use App\Support\Text;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;

/** Posts of one forum that hold every word, newest first. */
class SearchForum extends Component
{
    // shortcut: shows the newest 50 matches, add pages when a forum has so many posts that people miss older ones.
    private const LIMIT = 50;

    #[Locked]
    public Activity $activity;

    #[Url(as: 'search')]
    public string $words = '';

    public function mount(): void
    {
        abort_if($this->activity->forum === null, 404);
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);
        $posts = $this->matches();

        return view('livewire.forums.search-forum', [
            'posts' => $posts,
            'excerpts' => $posts->mapWithKeys(fn (Post $post) => [$post->id => $this->excerpt($post->body)]),
        ])->layoutData(['course' => $this->activity->course, 'activity' => $this->activity])
            ->title(__('Search :forum', ['forum' => $this->activity->title]));
    }

    /** The text around the first match. Escaped first, so the marks are the only HTML. */
    private function excerpt(string $body): HtmlString
    {
        $text = Str::squish(html_entity_decode(strip_tags(Markdown::render($body)->toHtml()), ENT_QUOTES));
        $words = $this->terms();
        $part = e(Str::excerpt($text, $words[0], ['radius' => 140]) ?? Str::limit($text, 280));
        $pattern = implode('|', array_map(fn (string $word) => preg_quote(e($word), '/'), $words));

        return new HtmlString(preg_replace("/({$pattern})/iu", '<mark>$1</mark>', $part) ?? $part);
    }

    /** @return list<string> */
    private function terms(): array
    {
        return array_slice(preg_split('/\s+/', Str::limit(trim($this->words), 100, ''), flags: PREG_SPLIT_NO_EMPTY), 0, 5);
    }

    /** @return Collection<int, Post> */
    private function matches(): Collection
    {
        $user = Auth::user();

        if ($this->terms() === []) {
            return collect();
        }

        $posts = Post::query()
            ->whereIn('discussion_id', Discussion::query()->listedFor($user, $this->activity)->select('id'))
            ->readableBy($user, $this->activity)
            ->with(['user', 'discussion'])
            ->latest('id')->limit(self::LIMIT);

        foreach ($this->terms() as $word) {
            $posts->where(fn ($either) => $either
                ->where(fn ($body) => Text::contains($body, 'body', $word))
                ->orWhere(fn ($subject) => Text::contains($subject, 'subject', $word))
                ->orWhere(fn ($opening) => $opening->whereNull('parent_id')
                    ->whereHas('discussion', fn ($discussion) => Text::contains($discussion, 'title', $word))));
        }

        return $posts->get();
    }
}
