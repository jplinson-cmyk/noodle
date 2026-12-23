<?php

namespace App\Livewire\Wiki;

use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Activity;
use App\Models\WikiPage;
use App\Models\WikiVersion;
use App\Wiki\LineDiff;
use App\Wiki\WikiPages;
use App\Wiki\WikiSpaces;
use App\Wiki\WikiText;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;
use Livewire\WithPagination;

/** One page of a wiki with its tabs. The address says which: ?space=g12&title=Page+name&tab=history */
class WikiView extends Component
{
    use WithFileUploads, WithPagination;

    public const MAPS = ['list', 'index', 'links', 'orphaned', 'updated', 'mine'];

    #[Locked]
    public Activity $activity;

    #[Locked]
    public string $space = '';

    #[Locked]
    public string $title = '';

    #[Locked]
    public string $tab = 'view';

    /** The other wiki chosen in the menu. */
    public string $picked = '';

    public string $body = '';

    /** The version this person started writing from; 0 for a new page. */
    #[Locked]
    public int $base = 0;

    /** False while someone else holds the page. */
    #[Locked]
    public bool $writing = false;

    public string $comment = '';

    /** @var array<int, mixed> */
    public array $uploads = [];

    public string $from = '';

    public string $to = '';

    /** The old version, or the two compared versions, on screen. */
    #[Locked]
    public ?int $version = null;

    /** @var array{int, int}|null */
    #[Locked]
    public ?array $compared = null;

    public string $map = 'list';

    public function mount(Activity $activity): void
    {
        Gate::authorize('view', $activity);

        $spaces = $this->spaces();

        if ($spaces === []) {
            return;
        }

        $this->space = $this->picked = $this->asked('space') ?: array_key_first($spaces);
        $this->title = Str::squish($this->asked('title')) ?: $activity->wiki->first_page;

        abort_unless(isset($spaces[$this->space]) && Str::length($this->title) <= WikiPages::TITLE_LENGTH
            && ! preg_match('/[\[\]|]/', $this->title), 404);

        $page = $this->page();
        $this->title = $page->title ?? $this->title;
        $this->tab = isset($this->tabs($page)[$this->asked('tab')]) ? $this->asked('tab') : 'view';

        if ($this->tab === 'edit') {
            $this->startWriting($page);
        }
    }

    public function updatedPicked(): void
    {
        abort_unless(isset($this->spaces()[$this->picked]), 404);

        $this->redirect(WikiPages::url($this->activity, $this->picked, $this->activity->wiki->first_page), navigate: true);
    }

    public function save(): void
    {
        $page = $this->authorizeWriting();
        abort_unless($this->writing, 403);
        $this->validate(['body' => ['required', 'string', 'max:100000']], attributes: ['body' => __('text')]);

        try {
            $saved = WikiPages::write($this->activity, $this->space, $this->title, $this->body, Auth::user(), $this->base);
        } catch (ValidationException $e) {
            // The person has been told, so saving again replaces the newer version on purpose.
            $this->base = $this->page()->current->number ?? 0;

            throw $e;
        }

        $this->toastSaved($saved, $this->base, $page ? __('New version saved.') : __('Page created.'));
        $this->redirect(WikiPages::url($this->activity, $this->space, $this->title), navigate: true);
    }

    /** The browser asks for this every minute while the text box is open. */
    public function keepLock(): void
    {
        $page = $this->authorizeWriting();

        if ($page && $this->writing && ! WikiPages::lock($page, Auth::user())) {
            $this->addError('body', __(':name is writing in this page now. Your text is still here, but you cannot save it until they have finished.', ['name' => $page->locker->name ?? __('Someone else')]));

            return;
        }

        $this->skipRender();
    }

    public function takeOver(): void
    {
        $page = $this->pageOrFail();
        Gate::authorize('update', $page);
        Gate::authorize('moderate', $page);

        WikiPages::lock($page, Auth::user(), force: true);
        $this->startWriting($page);
    }

    public function stopWriting(): void
    {
        if ($page = $this->page()) {
            WikiPages::unlock($page, Auth::user());
        }

        $this->redirect(WikiPages::url($this->activity, $this->space, $this->title), navigate: true);
    }

    public function addComment(): void
    {
        $page = $this->pageOrFail();
        Gate::authorize('update', $page);
        $input = $this->validate(['comment' => ['required', 'string', 'max:5000']]);

        WikiPages::comment($page, Auth::user(), $input['comment']);

        $this->reset('comment');
        $this->setPage((int) ceil($page->comments()->count() / 20), 'comments');
        Flux::toast(variant: 'success', text: __('Comment added.'));
    }

    public function removeComment(int $id): void
    {
        $page = $this->pageOrFail();
        $comment = $page->comments()->findOrFail($id);
        Gate::authorize('deleteComment', [$page, $comment]);

        $comment->delete();
        Flux::toast(variant: 'success', text: __('Comment removed.'));
    }

    public function addFiles(): void
    {
        $page = $this->pageOrFail();
        Gate::authorize('update', $page);

        try {
            $this->validate(
                ['uploads' => ['required', 'array', 'max:10'], 'uploads.*' => [new AllowedFile($this->activity->course)]],
                attributes: ['uploads' => __('files')],
            );
        } catch (ValidationException $e) {
            // The next choice is added to this list, so one refused file would block all later ones.
            $this->reset('uploads');

            throw $e;
        }

        foreach ($this->uploads as $file) {
            FileStore::store($page, $file, 'content', Auth::user());
        }

        $this->reset('uploads');
        Flux::toast(variant: 'success', text: __('Files added.'));
    }

    public function removeFile(int $id): void
    {
        $file = $this->pageOrFail()->files()->findOrFail($id);
        Gate::authorize('delete', $file);

        FileStore::delete($file);
        Flux::toast(variant: 'success', text: __('File removed.'));
    }

    public function openVersion(int $number): void
    {
        $this->version = $this->version($this->pageOrFail(), $number)->number;
        $this->compared = null;
        $this->dispatch('wiki-result');
    }

    public function compare(): void
    {
        $input = $this->validate(['from' => ['required', 'integer'], 'to' => ['required', 'integer', 'different:from']], [
            'required' => __('Choose two versions to compare.'),
            'different' => __('Choose two different versions.'),
        ]);

        $numbers = [(int) min($input['from'], $input['to']), (int) max($input['from'], $input['to'])];
        abort_unless($this->pageOrFail()->versions()->whereIntegerInRaw('number', $numbers)->count() === 2, 404);

        $this->compared = $numbers;
        $this->version = null;
        $this->dispatch('wiki-result');
    }

    public function restoreVersion(int $number): void
    {
        $page = $this->pageOrFail();
        Gate::authorize('update', $page);
        $old = $this->version($page, $number);

        $saved = WikiPages::write($this->activity, $this->space, $page->title, $old->body, Auth::user(), $page->current->number);
        $this->toastSaved($saved, $page->current->number, __('Version :number is the current text again.', ['number' => $number]));
        $this->redirect(WikiPages::url($this->activity, $this->space, $page->title), navigate: true);
    }

    public function removeVersion(int $number): void
    {
        $page = $this->pageOrFail();
        Gate::authorize('moderate', $page);

        WikiPages::deleteVersion($page, $this->version($page, $number));
        $this->reset('version', 'compared', 'from', 'to');
        Flux::toast(variant: 'success', text: __('Version :number deleted.', ['number' => $number]));
    }

    public function removePage(int $id): void
    {
        $page = WikiPages::in($this->activity, $this->space)->findOrFail($id);
        Gate::authorize('moderate', $page);

        WikiPages::remove($page);
        Flux::toast(variant: 'success', text: __('Page removed.'));
    }

    public function restorePage(int $id): void
    {
        $page = WikiPages::in($this->activity, $this->space)->onlyTrashed()->findOrFail($id);
        Gate::authorize('moderate', $page);

        WikiPages::restore($page);
        Flux::toast(variant: 'success', text: __('Page restored.'));
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $spaces = $this->spaces();

        if ($this->space === '') {
            return view('livewire.wiki.no-wiki', ['individual' => $this->activity->wiki->mode === 'individual']);
        }

        abort_unless(isset($spaces[$this->space]), 404);

        $page = $this->page()?->load('current.user');
        $tabs = $this->tabs($page);
        $tab = isset($tabs[$this->tab]) ? $this->tab : 'view';
        $missing = ! $page && ! in_array($tab, ['edit', 'map', 'administration'], true);

        return view('livewire.wiki.wiki-view', [
            'spaces' => $spaces,
            'page' => $page,
            'tabs' => $tabs,
            'shownTab' => $missing ? 'missing' : $tab,
            'currentTab' => $missing ? 'view' : $tab,
            'canWrite' => isset($tabs['edit']),
            'canModerate' => Auth::user()->canMark($this->activity->course),
            'hidesPages' => Auth::user()->canTeach($this->activity->course) && WikiSpaces::hidesPages($this->activity),
            ...match ($page || $tab === 'map' ? $tab : '') {
                'view' => ['html' => WikiText::render($page->current->body, $this->activity, $this->space)],
                'edit' => ['writer' => $this->writing ? null : $page->locker],
                'comments' => ['comments' => $page->comments()->with('user')->paginate(20, pageName: 'comments')],
                'history' => $this->history($page),
                'files' => ['files' => $page->files()->with('uploader:id,name')->get()],
                'map' => $this->map($page),
                default => [],
            },
            ...$tab === 'administration' ? [
                'pages' => WikiPages::in($this->activity, $this->space)->with('current.user:id,name')->orderBy('title')->get(),
                'removed' => WikiPages::in($this->activity, $this->space)->onlyTrashed()->orderByDesc('deleted_at')->get(),
            ] : [],
        ]);
    }

    /** @return array<string, mixed> */
    private function history(WikiPage $page): array
    {
        $texts = $page->versions()->with('user:id,name')->whereIn('number', $this->compared ?? [$this->version])->orderBy('number')->get();

        return [
            'versions' => $page->versions()->with('user:id,name')->orderByDesc('number')
                ->paginate(20, ['id', 'wiki_page_id', 'number', 'user_id', 'created_at'], 'versions'),
            'old' => $this->version ? $texts->first() : null,
            'oldHtml' => $this->version && $texts->isNotEmpty() ? WikiText::render($texts[0]->body, $this->activity, $this->space) : null,
            'changes' => $this->compared && $texts->count() === 2 ? LineDiff::between($texts[0]->body, $texts[1]->body) : null,
        ];
    }

    /**
     * shortcut: reads the text of every page in this wiki, store the links in a table when wikis grow past a few hundred pages.
     *
     * @return array<string, mixed>
     */
    private function map(?WikiPage $page): array
    {
        /** @var Collection<string, WikiPage> $pages */
        $pages = WikiPages::in($this->activity, $this->space)->with('current.user:id,name')->orderBy('title_key')->get()->keyBy('title_key');
        $links = $pages->map(fn (WikiPage $one) => WikiText::links($one->current->body));
        $first = WikiPages::key($this->activity->wiki->first_page);
        $here = WikiPages::key($this->title);
        $map = in_array($this->map, self::MAPS, true) ? $this->map : 'list';

        return [
            'shownMap' => $map,
            'hasPages' => $pages->isNotEmpty(),
            ...match ($map) {
                'list' => ['groups' => $pages->groupBy(fn (WikiPage $one) => Str::upper(Str::substr($one->title, 0, 1)))],
                'index' => ['tree' => $this->tree($pages->has($first) ? $first : $here, $pages, $links->all())],
                'links' => [
                    'linksTo' => $links[$here] ?? [],
                    'linkedFrom' => $pages->filter(fn (WikiPage $one, string $key) => $key !== $here && isset($links[$key][$here])),
                    'written' => $pages,
                ],
                'orphaned' => ['listed' => $pages->reject(fn (WikiPage $one, string $key) => $key === $first
                    || $links->contains(fn (array $targets, string $source) => $source !== $key && isset($targets[$key])))],
                'updated' => ['listed' => $pages->sortByDesc(fn (WikiPage $one) => $one->current->created_at)],
                'mine' => ['listed' => $pages->only(WikiPages::in($this->activity, $this->space)
                    ->whereHas('versions', fn ($version) => $version->whereBelongsTo(Auth::user()))->pluck('id')->all())],
            },
        ];
    }

    /**
     * Every page that can be reached from the first one, once, under the page that leads to it.
     *
     * @param  Collection<string, WikiPage>  $pages
     * @param  array<string, array<string, string>>  $links
     * @return list<array{level: int, title: string, written: bool}>
     */
    private function tree(string $start, Collection $pages, array $links): array
    {
        $tree = [];
        $seen = [];
        $stack = [[$start, $pages[$start]->title ?? '', 1]];

        while ([$key, $title, $level] = array_pop($stack)) {
            if (isset($seen[$key]) || $title === '') {
                continue;
            }

            $seen[$key] = true;
            $tree[] = ['level' => $level, 'title' => $pages[$key]->title ?? $title, 'written' => isset($pages[$key])];

            foreach (array_reverse($links[$key] ?? [], true) as $next => $label) {
                $stack[] = [(string) $next, $label, $level + 1];
            }
        }

        return $tree;
    }

    /** @return array<string, string> */
    private function tabs(?WikiPage $page): array
    {
        $write = $page
            ? Gate::allows('update', $page)
            : Gate::allows('create', [WikiPage::class, $this->activity, $this->space]);

        return [
            'view' => __('View'),
            ...$write ? ['edit' => __('Edit')] : [],
            'comments' => __('Comments'),
            'history' => __('History'),
            'map' => __('Map'),
            'files' => __('Files'),
            ...Auth::user()->canMark($this->activity->course) ? ['administration' => __('Administration')] : [],
        ];
    }

    private function startWriting(?WikiPage $page): void
    {
        $this->writing = $page === null || WikiPages::lock($page, Auth::user());
        $this->body = $page->current->body ?? '';
        $this->base = $page->current->number ?? 0;
    }

    /** Text that was the same already makes no version. */
    private function toastSaved(WikiPage $page, int $before, string $done): void
    {
        $page->current->number === $before
            ? Flux::toast(text: __('Nothing changed: the text was the same already.'))
            : Flux::toast(variant: 'success', text: $done);
    }

    private function authorizeWriting(): ?WikiPage
    {
        $page = $this->page();

        $page
            ? Gate::authorize('update', $page)
            : Gate::authorize('create', [WikiPage::class, $this->activity, $this->space]);

        return $page;
    }

    /** @return array<string, string> */
    private function spaces(): array
    {
        return once(fn () => WikiSpaces::readableBy(Auth::user(), $this->activity));
    }

    private function page(): ?WikiPage
    {
        return WikiPages::find($this->activity, $this->space, $this->title)?->setRelation('activity', $this->activity);
    }

    private function pageOrFail(): WikiPage
    {
        $page = $this->page() ?? abort(404);
        Gate::authorize('view', $page);

        return $page;
    }

    private function version(WikiPage $page, int $number): WikiVersion
    {
        // Written into the query, because PostgreSQL stops with an error at a value too big for the column.
        return $page->versions()->whereIntegerInRaw('number', [$number])->firstOrFail();
    }

    private function asked(string $key): string
    {
        $value = request()->query($key);

        return is_string($value) ? $value : '';
    }
}
