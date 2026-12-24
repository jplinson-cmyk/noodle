<?php

namespace Addons\Certificates\Livewire;

use Addons\Certificates\Certificates;
use Addons\Certificates\Models\Issued;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\People\Download;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Who received the certificate. Teachers withdraw it and give it back here. */
class IssuedList extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'certificates', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function withdraw(int $id): void
    {
        Gate::authorize('update', $this->activity);
        Certificates::withdraw($this->issued()->findOrFail($id), Auth::user());
        Flux::toast(variant: 'success', text: __('Certificate withdrawn.'));
    }

    public function giveBack(int $id): void
    {
        Gate::authorize('update', $this->activity);
        Certificates::giveBack($this->issued()->findOrFail($id));
        Flux::toast(variant: 'success', text: __('The certificate is valid again.'));
    }

    public function downloadTable(string $format): StreamedResponse
    {
        Gate::authorize('update', $this->activity);
        Download::start('certificates.list.downloaded', $this->activity, $this->activity->course);

        return Download::table($format, $this->activity->title.' '.__('Certificates given'), [
            __('Name'), __('Email address'), __('Received'), __('Code'), __('Grade'), __('Status'),
        ], $this->issued()->lazy(500)->map(fn (Issued $issued) => [
            $issued->user->name, $issued->user->email, LocalTime::display($issued->issued_at), $issued->spacedCode(),
            $issued->grade_text, $issued->withdrawn_at ? __('Withdrawn') : __('Valid'),
        ]));
    }

    public function render(): View
    {
        return view('certificates::livewire.issued-list', [
            'rows' => $this->issued()->paginate(50),
            'teacher' => Auth::user()->can('update', $this->activity),
        ])->title(__('Certificates given: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Builder<Issued> latest first, and for an assistant only their own groups */
    private function issued(): Builder
    {
        return $this->limitToGroup(Issued::where('activity_id', $this->activity->id), $this->activity)
            ->with('user')->orderByDesc('issued_at')->orderByDesc('id');
    }
}
