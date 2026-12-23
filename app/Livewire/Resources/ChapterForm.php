<?php

namespace App\Livewire\Resources;

use App\Models\Activity;
use App\Models\BookChapter;
use App\Resources\BodyImages;
use App\Resources\Chapters;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Adds a chapter to a book (after ?after=, or at the end) or edits one. */
class ChapterForm extends Component
{
    use WithFileUploads;

    #[Locked]
    public Activity $activity;

    #[Locked]
    public ?int $chapterId = null;

    #[Locked]
    public ?int $afterId = null;

    public string $title = '';

    public bool $is_subchapter = false;

    public ?string $body = '';

    public mixed $image = null;

    public ?string $image_alt = '';

    public function mount(Activity $activity, ?string $chapter = null): void
    {
        abort_unless($activity->type === 'book', 404);
        Gate::authorize('update', $activity);

        if ($chapter !== null) {
            $row = $activity->book->chapters()->findOrFail((int) $chapter);
            $this->chapterId = $row->id;
            $this->fill($row->only('title', 'is_subchapter', 'body'));
        } elseif ($after = request()->integer('after')) {
            $this->afterId = $activity->book->chapters()->findOrFail($after)->id;
        }
    }

    public function hydrate(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function save(): void
    {
        $valid = $this->validate([
            'title' => ['required', 'string', 'max:255'],
            'is_subchapter' => ['boolean'],
            'body' => ['nullable', 'required_without:image', 'string', 'max:200000'],
            'image' => BodyImages::rules(),
            'image_alt' => ['nullable', 'required_with:image', 'string', 'max:300'],
        ], [
            'body.required_without' => __('Write some content or add an image.'),
            'image_alt.required_with' => __('Describe the image for people who cannot see it.'),
        ], ['body' => __('content'), 'image_alt' => __('image description')]);

        $chapter = DB::transaction(function () use ($valid) {
            $book = $this->activity->book;
            $chapter = $this->chapterId
                ? $book->chapters()->findOrFail($this->chapterId)
                : Chapters::add($book, $this->afterId ? $book->chapters()->find($this->afterId) : null, $valid['title'], $valid['is_subchapter']);

            $body = BodyImages::append($chapter, (string) $valid['body'], $valid['image'], $valid['image_alt']);
            $chapter->update([
                'title' => $valid['title'],
                'body' => $body,
                'is_subchapter' => $valid['is_subchapter'] && ! $this->isFirst($chapter),
            ]);
            BodyImages::prune($chapter, $body);

            return $chapter;
        });

        // Kept, so a second click edits this chapter instead of adding another.
        $this->chapterId = $chapter->id;

        $this->redirect(route('activities.show', [$this->activity, 'chapter' => $chapter->id]), navigate: true);
    }

    public function render(): View
    {
        $chapter = $this->chapterId ? $this->activity->book->chapters()->find($this->chapterId) : null;

        return view('livewire.resources.chapter-form', [
            'mustBeMain' => $chapter ? $this->isFirst($chapter) : $this->activity->book->chapters()->doesntExist(),
        ])->title($this->chapterId ? __('Edit chapter') : __('Add chapter'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function isFirst(BookChapter $chapter): bool
    {
        return $this->activity->book->chapters()->value('id') === $chapter->id;
    }
}
