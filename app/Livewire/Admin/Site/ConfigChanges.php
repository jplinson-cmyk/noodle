<?php

namespace App\Livewire\Admin\Site;

use App\Models\AuditEvent;
use App\Settings\SettingsRegistry;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Setting changes')]
class ConfigChanges extends Component
{
    use WithPagination;

    public function boot(): void
    {
        Gate::authorize('view-audit-log');
    }

    public function render(): View
    {
        $changes = AuditEvent::with('user:id,name')->where('name', 'settings.changed')->latest('created_at')->latest('id')->paginate(50);
        $fields = array_merge(...array_column(SettingsRegistry::pages(), 'fields'));

        // The choices of a list can be a query, so they are fetched once and not for every row.
        foreach ($changes->pluck('data.key')->unique() as $key) {
            if ($options = $fields[$key]['options'] ?? null) {
                $choices = $options();
                $fields[$key]['options'] = fn () => $choices;
            }
        }

        return view('livewire.admin.site.config-changes', [
            'changes' => $changes->through(function (AuditEvent $event) use ($fields): array {
                $key = (string) ($event->data['key'] ?? '');
                $field = $fields[$key] ?? null;

                return [
                    'id' => $event->id,
                    'at' => $event->created_at,
                    'who' => $event->user->name ?? __('System'),
                    'setting' => $field ? __($field['label']) : $key,
                    'old' => SettingsRegistry::describe($field, $event->data['old'] ?? null),
                    'new' => SettingsRegistry::describe($field, $event->data['new'] ?? null),
                ];
            }),
        ])->layoutData(['wide' => true]);
    }
}
