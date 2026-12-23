<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Presets')])

    <h2 class="text-2xl/7 font-bold">{{ __('Presets') }}</h2>
    <p>{{ __('A preset adds its fields and, if it has them, its templates. Fields you already have and all entries stay.') }}</p>

    <ul class="grid gap-4 sm:grid-cols-2">
        @foreach ($ready as $key => $choice)
            <li wire:key="preset-{{ $key }}">
                <x-card class="flex h-full flex-col gap-3">
                    <h3 class="font-semibold text-ink">{{ $choice['label'] }}</h3>
                    <p>{{ $choice['description'] }}</p>
                    <p class="text-sm text-muted">{{ implode(', ', array_column($choice['fields'], 'name')) }}</p>
                    <div class="mt-auto">
                        <flux:button size="sm" wire:click="applyReady('{{ $key }}')" :aria-label="__('Use the preset :name', ['name' => $choice['label']])">{{ __('Use this preset') }}</flux:button>
                    </div>
                </x-card>
            </li>
        @endforeach
    </ul>

    <x-card class="space-y-6">
        <form wire:submit="applyFile" @if ($activity->recordSet->list_template ?? $activity->recordSet->single_template) wire:confirm="{{ __('Templates in the file replace yours. Import it?') }}" @endif class="space-y-4">
            <h3 class="font-semibold text-ink">{{ __('Import a preset') }}</h3>
            <x-file-input wire:model="preset" accept=".json,application/json" :label="__('Preset file')" :description="__('A file saved here from another Database.')" />
            <flux:button type="submit">{{ __('Import preset') }}</flux:button>
        </form>
        @if ($fields->isNotEmpty())
            <div class="space-y-3 border-t border-line pt-6">
                <h3 class="font-semibold text-ink">{{ __('Export this database as a preset') }}</h3>
                <p>{{ __('Saves the fields and templates to a file, without any entries.') }}</p>
                <flux:button icon="arrow-down-tray" wire:click="saveToFile">{{ __('Save as preset file') }}</flux:button>
            </div>
        @endif
    </x-card>
</div>
