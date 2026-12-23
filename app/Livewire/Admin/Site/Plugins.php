<?php

namespace App\Livewire\Admin\Site;

use App\Activities\ActivityTypes;
use App\Models\Activity;
use App\Settings\Settings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Every activity type, with a switch. A type that is off cannot be added any more; activities that exist keep working. */
#[Title('Activity types')]
class Plugins extends Component
{
    /** @var array<string, bool> type key => on */
    public array $enabled = [];

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function mount(): void
    {
        $off = Settings::get('disabled_activity_types');

        foreach (array_keys(ActivityTypes::all()) as $key) {
            $this->enabled[$key] = ! in_array($key, $off, true);
        }
    }

    public function updatedEnabled(mixed $on, string $key): void
    {
        $type = ActivityTypes::get($key);
        $off = array_values(array_diff(Settings::get('disabled_activity_types'), [$key]));

        Settings::change('disabled_activity_types', $on ? $off : [...$off, $key]);

        Flux::toast(variant: 'success', text: $on
            ? __(':type can be added to courses again.', ['type' => $type->label()])
            : __(':type can no longer be added to courses.', ['type' => $type->label()]));
    }

    public function render(): View
    {
        $types = collect(ActivityTypes::all())->sortBy(fn ($type) => $type->label());

        return view('livewire.admin.site.plugins', [
            'types' => $types,
            'count' => $types->keys()->diff(Settings::get('disabled_activity_types'))->count(),
            'used' => Activity::query()->toBase()->whereNull('deleted_at')->groupBy('type')->selectRaw('type, count(*) as total')->pluck('total', 'type'),
        ]);
    }
}
