<?php

namespace App\Livewire\Records;

use App\Models\Activity;
use App\Records\Presets;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Livewire\WithFileUploads;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Start from a ready-made set of fields, or carry fields and layouts from one Database to another. */
class PresetPicker extends DatabasePage
{
    use WithFileUploads;

    public mixed $preset = null;

    public function mount(Activity $activity): void
    {
        $this->check();
    }

    protected function allow(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function applyReady(string $key): void
    {
        $this->apply(Presets::ready()[$key] ?? abort(404));
    }

    public function applyFile(): void
    {
        $this->validate(['preset' => ['required', 'file', 'max:500', 'extensions:json']], attributes: ['preset' => __('preset file')]);
        $this->apply(Presets::fromJson($this->preset->get()));
    }

    public function saveToFile(): StreamedResponse
    {
        $json = Presets::toJson($this->activity);

        return response()->streamDownload(fn () => print $json,
            (Str::slug($this->activity->title) ?: 'database').'-preset.json', ['Content-Type' => 'application/json']);
    }

    public function render(): View
    {
        return $this->page('preset-picker', __('Presets'), ['ready' => Presets::ready()]);
    }

    /** @param  array<string, mixed>  $preset */
    private function apply(array $preset): void
    {
        $added = Presets::apply($this->activity, $preset);

        Flux::toast(variant: 'success', text: trans_choice('{0} Preset used. All its fields were here already.|{1} Preset used. One field added.|[2,*] Preset used. :count fields added.', $added));
        $this->redirectRoute('records.fields', $this->activity, navigate: true);
    }
}
