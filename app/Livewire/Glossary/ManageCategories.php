<?php

namespace App\Livewire\Glossary;

use App\Models\Activity;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The categories entries can be put in. */
class ManageCategories extends Component
{
    #[Locked]
    public Activity $activity;

    public string $name = '';

    #[Locked]
    public ?int $editing = null;

    public string $newName = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'glossary', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', $this->activity);
    }

    public function add(): void
    {
        $this->name = Str::squish($this->name);
        $this->validate(['name' => $this->nameRules()], attributes: ['name' => __('name')]);

        $this->activity->glossary->categories()->create(['name' => $this->name]);
        $this->reset('name');
        Flux::toast(variant: 'success', text: __('Category added.'));
    }

    public function edit(?int $id): void
    {
        $this->resetErrorBag();
        $this->editing = $id;
        $this->newName = $id ? $this->activity->glossary->categories()->findOrFail($id)->name : '';
    }

    public function rename(): void
    {
        $category = $this->activity->glossary->categories()->findOrFail((int) $this->editing);
        $this->newName = Str::squish($this->newName);
        $this->validate(['newName' => $this->nameRules($category->id)], attributes: ['newName' => __('name')]);

        $category->update(['name' => $this->newName]);
        $this->reset('editing', 'newName');
        Flux::toast(variant: 'success', text: __('Category renamed.'));
    }

    /** The entries stay; only the label goes. */
    public function delete(int $id): void
    {
        $category = $this->activity->glossary->categories()->findOrFail($id);
        DB::transaction(function () use ($category) {
            $category->entries()->detach();
            $category->delete();
        });
        Flux::toast(variant: 'success', text: __('Category deleted.'));
    }

    public function render(): View
    {
        return view('livewire.glossary.manage-categories', [
            'categories' => $this->activity->glossary->categories()->withCount('entries')->get(),
        ])->title(__('Categories'))->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return list<mixed> */
    private function nameRules(?int $except = null): array
    {
        return ['required', 'string', 'max:100', Rule::unique('glossary_categories', 'name')->where('activity_id', $this->activity->id)->ignore($except)];
    }
}
