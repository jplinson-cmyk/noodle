<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Import entries')])

    <form wire:submit="importRows" class="space-y-6">
        <x-card class="space-y-6">
            <h2 class="text-xl/6 font-bold text-ink">{{ __('Import entries') }}</h2>
            <p>{{ __('Use a CSV file with the field names in the first row. Each row below becomes one entry in your name, approved at once. If a row has a mistake, nothing is imported.') }}</p>
            <div>
                <p class="font-semibold text-ink">{{ __('Columns this database knows') }}</p>
                <ul class="mt-1 list-disc ps-6">
                    @foreach ($columns as $field)
                        <li class="wrap-anywhere">
                            {{ $field->name }}
                            <span class="text-muted">
                                &middot; {{ $types[$field->type]['label'] }}
                                @if ($field->is_required) &middot; {{ __('required') }} @endif
                                @if ($field->type === 'date') &middot; {{ __('for example 2026-03-31') }} @endif
                                @if (in_array($field->type, App\Records\Fields::SEVERAL, true)) &middot; {{ __('put | between several choices') }} @endif
                            </span>
                        </li>
                    @endforeach
                </ul>
                <p class="mt-2 text-sm text-muted">{{ __('Other columns are ignored. Pictures and files cannot be imported.') }}</p>
            </div>
            @if ($missing->isNotEmpty())
                <x-alert tone="warning">{{ __('These required fields stay empty: :names. Add the files later by editing each entry.', ['names' => $missing->implode(', ')]) }}</x-alert>
            @endif
            @if ($groups->isNotEmpty())
                <flux:select wire:model="group" :label="__('Group')">
                    <flux:select.option value="">{{ __('Everyone') }}</flux:select.option>
                    @foreach ($groups as $choice)
                        <flux:select.option :value="(string) $choice->id">{{ $choice->name }}</flux:select.option>
                    @endforeach
                </flux:select>
            @endif
            <x-file-input wire:model="csv" accept=".csv,text/csv" :label="__('CSV file')" :description="__('Up to 2 MB and :number rows.', ['number' => App\Records\Spreadsheet::MOST_ROWS])" />
            @if (count($errors->get('csv')) > 1)
                <ul role="alert" class="list-disc ps-6 text-danger">
                    @foreach (array_slice($errors->get('csv'), 1) as $problem)
                        <li>{{ $problem }}</li>
                    @endforeach
                </ul>
            @endif
        </x-card>
        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Import') }}</flux:button>
            <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
