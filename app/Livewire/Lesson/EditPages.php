<?php

namespace App\Livewire\Lesson;

use App\Lesson\Pages;
use App\Models\Activity;
use App\Models\LessonAttempt;
use App\Models\LessonPage;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;

/** All pages of a lesson in order. */
class EditPages extends Component
{
    #[Locked]
    public Activity $activity;

    #[Url]
    public bool $expanded = false;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'lesson', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', $this->activity);
    }

    public function move(int $id, int $by): void
    {
        abort_unless(abs($by) === 1, 404);
        Pages::move($this->activity->lesson, $this->page($id), $by);
    }

    public function duplicate(int $id): void
    {
        $page = $this->page($id);
        Pages::add($this->activity->lesson, $page, ['title' => mb_substr(__(':title (copy)', ['title' => $page->title]), 0, 200)]
            + $page->only('type', 'body', 'in_menu', 'allows_several', 'answers'));
        Flux::toast(variant: 'success', text: __('Page copied.'));
    }

    public function delete(int $id): void
    {
        $this->page($id)->delete();
        Flux::toast(variant: 'success', text: __('Page deleted.'));
    }

    public function render(): View
    {
        $pages = $this->activity->lesson->pages()->get();
        $this->activity->lesson->setRelation('pages', $pages);

        return view('livewire.lesson.edit-pages', [
            'pages' => $pages,
            'types' => Pages::types(),
            'jumps' => Pages::jumps($this->activity),
            'attempted' => LessonAttempt::where('activity_id', $this->activity->id)->where('is_preview', false)->exists(),
        ])->title(__('Edit pages'))->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function page(int $id): LessonPage
    {
        return $this->activity->lesson->pages()->findOrFail($id);
    }
}
