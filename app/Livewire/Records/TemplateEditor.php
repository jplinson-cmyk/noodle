<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Records\Records;
use App\Records\Templates;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;

/** The teacher's own layout for the list and for a single entry. Empty means Noodle lays the entry out. */
class TemplateEditor extends DatabasePage
{
    public ?string $list_template = '';

    public ?string $single_template = '';

    public function mount(Activity $activity): void
    {
        $this->check();
        $this->list_template = $activity->recordSet->list_template;
        $this->single_template = $activity->recordSet->single_template;
    }

    protected function allow(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function save(): void
    {
        $valid = $this->validate([
            'list_template' => ['nullable', 'string', 'max:20000'],
            'single_template' => ['nullable', 'string', 'max:20000'],
        ]);

        $this->activity->recordSet->update(array_map(fn (?string $text) => blank($text) ? null : $text, $valid));
        Flux::toast(variant: 'success', text: __('Templates saved.'));
    }

    /** Puts every field in both boxes, to change from there. Nothing is saved yet. */
    public function insertExample(): void
    {
        $this->list_template = $this->single_template = Templates::example($this->fields());
    }

    public function render(): View
    {
        return $this->page('template-editor', __('Templates'), [
            'sample' => Records::visible(Auth::user(), $this->activity)->with('values', 'files', 'user')->latest('id')->first(),
        ]);
    }
}
