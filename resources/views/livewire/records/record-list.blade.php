<section class="space-y-4" aria-label="{{ __('Entries') }}">
    @if ($fields->isEmpty())
        <x-card>
            <x-empty-state icon="circle-stack" :title="__('This database has no fields yet')">
                {{ $canSetUp ? __('Choose what an entry consists of, or start from a preset.') : __('Your teacher is still setting it up.') }}
                @if ($canSetUp)
                    <x-slot:actions>
                        <flux:button variant="primary" :href="route('records.fields', $activity)" wire:navigate>{{ __('Add fields') }}</flux:button>
                        <flux:button :href="route('records.presets', $activity)" wire:navigate>{{ __('Use a preset') }}</flux:button>
                    </x-slot:actions>
                @endif
            </x-empty-state>
        </x-card>
    @else
        @include('livewire.records.toolbar', ['single' => false])

        @if ($refusal)
            <x-alert>{{ $refusal }}</x-alert>
        @endif
        @if ($missingToComplete)
            <x-alert>{{ trans_choice('{1} Add one more entry to complete this activity.|[2,*] Add :count more entries to complete this activity.', $missingToComplete) }}</x-alert>
        @endif
        @if ($missingToView)
            <x-alert>{{ trans_choice('{1} Add one more entry to see the entries of others.|[2,*] Add :count more entries to see the entries of others.', $missingToView) }}</x-alert>
        @endif

        @include('livewire.groups.picker', ['activity' => $activity])

        <x-card class="space-y-4">
            <div class="flex flex-wrap items-end gap-4">
                <div class="min-w-0 flex-1 basis-56"><flux:input type="search" wire:model.live.debounce.400ms="search" icon="magnifying-glass" :label="__('Search')" /></div>
                <div class="min-w-0 flex-1 basis-40">
                    <flux:select wire:model.live="sort" :label="__('Sort by')">@include('livewire.records.sort-options')</flux:select>
                </div>
                <div class="min-w-0 flex-1 basis-32">
                    <flux:select wire:model.live="order" :label="__('Order')">
                        <flux:select.option value="asc">{{ __('Ascending') }}</flux:select.option>
                        <flux:select.option value="desc">{{ __('Descending') }}</flux:select.option>
                    </flux:select>
                </div>
            </div>
            <details wire:ignore.self>
                <summary class="cursor-pointer text-accent-content">{{ __('Advanced search') }}</summary>
                <div class="mt-4 grid gap-4 sm:grid-cols-2">
                    @foreach ($fields->whereNotIn('type', App\Records\Fields::FILES) as $field)
                        @php $model = 'filters.'.App\Records\Fields::key($field); @endphp
                        <div wire:key="filter-{{ $field->id }}">
                            @if ($field->choices)
                                <flux:select wire:model.live="{{ $model }}" :label="$field->name">
                                    <flux:select.option value="">{{ __('Any') }}</flux:select.option>
                                    @foreach ($field->choices as $choice)
                                        <flux:select.option :value="$choice">{{ $choice }}</flux:select.option>
                                    @endforeach
                                </flux:select>
                            @else
                                <flux:input :type="$field->type === 'date' ? 'date' : 'text'" wire:model.live.debounce.400ms="{{ $model }}" :label="$field->name" />
                            @endif
                        </div>
                    @endforeach
                </div>
            </details>
            @if ($staff && ($waitingCount || $waiting))
                <flux:checkbox wire:model.live="waiting" :label="__('Only entries that wait for approval (:count)', ['count' => $waitingCount])" />
            @endif
            @if ($filtered)
                <flux:button size="sm" wire:click="clearSearch">{{ __('Clear search') }}</flux:button>
            @endif
        </x-card>

        <p role="status" class="text-sm text-muted">{{ trans_choice('{0} No entries.|{1} One entry.|[2,*] :count entries.', $records->total()) }}</p>

        @if ($records->isEmpty())
            <x-card>
                <x-empty-state icon="circle-stack" :title="$filtered ? __('No entry matches your search') : __('No entries yet')" />
            </x-card>
        @else
            <ul class="space-y-4">
                @foreach ($records as $record)
                    <li wire:key="record-{{ $record->id }}" class="flex items-start gap-3">
                        @if ($staff)
                            <flux:checkbox wire:model.live="selected" :value="(string) $record->id" class="mt-6" :aria-label="__('Select the entry of :name', ['name' => $record->user->name])" />
                        @endif
                        <div class="min-w-0 flex-1">
                            @include('livewire.records.entry', ['single' => false])
                        </div>
                    </li>
                @endforeach
            </ul>

            <flux:pagination :paginator="$records" />
        @endif

        @if ($staff && $selected)
            <div role="region" aria-label="{{ __('Selected entries') }}" class="sticky bottom-20 z-10 flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface p-3">
                <span>{{ trans_choice('{1} One entry selected|[2,*] :count entries selected', count($selected)) }}</span>
                @if ($set->needs_approval)
                    <flux:button wire:click="approveSelected">{{ __('Approve') }}</flux:button>
                @endif
                <flux:button variant="danger" wire:click="deleteSelected" wire:confirm="{{ __('Delete the selected entries?') }}">{{ __('Delete') }}</flux:button>
                <flux:button variant="ghost" wire:click="$set('selected', [])">{{ __('Clear selection') }}</flux:button>
            </div>
        @endif
    @endif
</section>
