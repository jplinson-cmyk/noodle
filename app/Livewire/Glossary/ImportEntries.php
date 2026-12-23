<?php

namespace App\Livewire\Glossary;

use App\Glossary\Spreadsheet;
use App\Models\Activity;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Takes entries out as a CSV file and brings them in from one. */
class ImportEntries extends Component
{
    use WithFileUploads;

    #[Locked]
    public Activity $activity;

    public mixed $csv = null;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'glossary', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', $this->activity);
    }

    public function importRows(): void
    {
        $this->validate(['csv' => ['required', 'file', 'max:2048', 'extensions:csv,txt']], attributes: ['csv' => __('CSV file')]);

        ['added' => $added, 'skipped' => $skipped] = Spreadsheet::import($this->activity, Auth::user(), $this->csv->getRealPath());
        $this->reset('csv');

        Flux::toast(variant: 'success', text: trans_choice('{0} No entry added.|{1} One entry added.|[2,*] :count entries added.', $added)
            .($skipped ? ' '.trans_choice('{1} One was already in the glossary.|[2,*] :count were already in the glossary.', $skipped) : ''));
        $this->redirectRoute('activities.show', $this->activity, navigate: true);
    }

    public function render(): View
    {
        return view('livewire.glossary.import-entries')->title(__('Import and export'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }
}
