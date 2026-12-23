<?php

namespace App\Livewire\Feedback;

use App\Feedback\Analysis;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Models\Activity;
use App\Models\FeedbackResponse;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One response, with the ones before and after it. */
class ShowResponse extends Component
{
    #[Locked]
    public Activity $activity;

    /** The random number, never the id: ids follow the order people answered in, which would trace an anonymous answer. */
    #[Locked]
    public int $number;

    public function mount(Activity $activity, int $response): void
    {
        $this->activity = $activity;
        $this->number = $response;
    }

    public function booted(): void
    {
        abort_unless($this->activity->type === 'feedback', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function delete(): void
    {
        Gate::authorize('update', $this->activity);

        Responses::delete($this->activity, $this->response());
        session()->flash('status', __('Response deleted.'));
        $this->redirectRoute('feedback.responses', $this->activity, navigate: true);
    }

    public function render(): View
    {
        $response = $this->response();
        $items = $this->activity->feedback->items->whereIn('type', [...Questions::ASKED, 'information'])->values();
        $all = fn () => Analysis::responses($this->activity, Auth::user());

        return view('livewire.feedback.show-response', [
            'response' => $response,
            'name' => $name = $response->displayName($all()->where('number', '<=', $this->number)->count()),
            'items' => $items,
            'texts' => Responses::texts($response, $items),
            'before' => $all()->where('number', '<', $this->number)->max('number'),
            'after' => $all()->where('number', '>', $this->number)->min('number'),
        ])->title($name)
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function response(): FeedbackResponse
    {
        return Analysis::responses($this->activity, Auth::user())->with(['user:id,name', 'answers'])->where('number', $this->number)->firstOrFail();
    }
}
