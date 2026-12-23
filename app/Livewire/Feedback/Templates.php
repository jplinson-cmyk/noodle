<?php

namespace App\Livewire\Feedback;

use App\Feedback\Questions;
use App\Models\Activity;
use App\Models\FeedbackItem;
use App\Models\FeedbackTemplate;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Save the questions of a survey to use them again in this course, or on the whole site. */
class Templates extends Component
{
    #[Locked]
    public Activity $activity;

    public string $title = '';

    public bool $everywhere = false;

    public function booted(): void
    {
        abort_unless($this->activity->type === 'feedback', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', $this->activity);
    }

    public function save(): void
    {
        $this->validate(['title' => ['required', 'string', 'max:200'], 'everywhere' => ['boolean']]);
        abort_if($this->everywhere && ! Auth::user()->managesSite(), 403);

        $items = $this->activity->feedback->items;

        if ($items->isEmpty()) {
            $this->addError('title', __('This survey has no questions to save yet.'));

            return;
        }

        FeedbackTemplate::create([
            'course_id' => $this->everywhere ? null : $this->activity->course_id,
            'user_id' => Auth::id(),
            'title' => $this->title,
            'items' => $items->map->only('type', 'prompt', 'label', 'is_required', 'options')->values()->all(),
        ]);

        $this->reset('title', 'everywhere');
        Flux::toast(variant: 'success', text: __('Template saved.'));
    }

    public function useTemplate(int $id, bool $replace): void
    {
        $template = $this->templates()->findOrFail($id);

        DB::transaction(function () use ($template, $replace) {
            if ($replace) {
                // Soft delete, so answers that people already gave are kept.
                $this->activity->feedback->items()->get()->each(fn (FeedbackItem $item) => $item->delete());
            }

            foreach ($template->items as $item) {
                Questions::add($this->activity, $item);
            }
        });

        session()->flash('status', __('Questions added from ":title".', ['title' => $template->title]));
        $this->redirectRoute('feedback.questions', $this->activity, navigate: true);
    }

    public function delete(int $id): void
    {
        $template = $this->templates()->findOrFail($id);
        abort_if($template->course_id === null && ! Auth::user()->managesSite(), 403);

        $template->delete();
        Flux::toast(variant: 'success', text: __('Template deleted.'));
    }

    public function render(): View
    {
        return view('livewire.feedback.templates', [
            'templates' => $this->templates()->orderBy('title')->get(),
            'answered' => $this->activity->feedback->responses()->exists(),
            'managesSite' => Auth::user()->managesSite(),
        ])->title(__('Templates'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Builder<FeedbackTemplate> of this course and of the whole site, never of another course */
    private function templates(): Builder
    {
        return FeedbackTemplate::where(fn (Builder $either) => $either
            ->whereNull('course_id')->orWhere('course_id', $this->activity->course_id));
    }
}
