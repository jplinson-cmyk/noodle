{{-- The filters of the question bank: one row per condition, used after "Apply filters". --}}
@php
    $any = ['' => __('Any')];
    $choices = [
        'type' => $any + collect($types)->mapWithKeys(fn ($type) => [$type->value => $type->label()])->all(),
        'tag' => $any + $allTags->mapWithKeys(fn ($tag) => [$tag => $tag])->all(),
        'state' => $any + ['ready' => __('Ready'), 'draft' => __('Draft')],
        'creator' => $any + $creators->all(),
    ];
    $active = array_filter(array_intersect_key(get_object_vars($this), $filterNames), fn ($value) => $value !== '');
@endphp
<form wire:submit="applyFilters" role="search" aria-label="{{ __('Filter questions') }}" class="mb-4 space-y-3 rounded-md border border-line bg-sunk p-3">
    @foreach ($conditions as $filter)
        <div wire:key="condition-{{ $filter }}" class="flex flex-wrap items-end gap-2">
            <div class="min-w-0 flex-1 sm:max-w-sm">
                @if ($filter === 'search')
                    <flux:input id="filter-search" type="search" icon="magnifying-glass" maxlength="100" wire:model="draft.search" :label="$filterNames[$filter]" />
                @else
                    <flux:select id="filter-{{ $filter }}" wire:model="draft.{{ $filter }}" :label="$filterNames[$filter]">
                        @foreach ($choices[$filter] as $value => $label)
                            <option value="{{ $value }}">{{ $label }}</option>
                        @endforeach
                    </flux:select>
                @endif
            </div>
            <flux:button variant="ghost" icon="x-mark" wire:click="dropCondition('{{ $filter }}')" :aria-label="__('Remove condition :name', ['name' => $filterNames[$filter]])" />
        </div>
    @endforeach

    <div class="flex flex-wrap gap-2">
        @if (count($conditions) < count($filterNames))
            <flux:dropdown position="bottom" align="start">
                <flux:button id="add-condition" icon="plus">{{ __('Add condition') }}</flux:button>
                <flux:menu>
                    @foreach (array_diff_key($filterNames, array_flip($conditions)) as $filter => $label)
                        <flux:menu.item wire:click="addCondition('{{ $filter }}')">{{ $label }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
        @endif
        <flux:button type="submit" variant="primary">{{ __('Apply filters') }}</flux:button>
        @if ($filtered)
            <flux:button wire:click="clearFilters">{{ __('Clear filters') }}</flux:button>
        @endif
    </div>

    @if ($active)
        <ul class="flex flex-wrap gap-2 text-sm" aria-label="{{ __('Filters in use') }}">
            @foreach ($active as $filter => $value)
                <li class="flex items-center gap-1 rounded-full border border-line-strong bg-surface py-1 ps-3 pe-1">
                    <span class="wrap-anywhere">{{ $filterNames[$filter] }}: {{ $choices[$filter][$value] ?? $value }}</span>
                    <button type="button" wire:click="dropCondition('{{ $filter }}')" class="flex size-6 items-center justify-center rounded-full hover:bg-sunk-strong" aria-label="{{ __('Remove filter :name', ['name' => $filterNames[$filter]]) }}"><flux:icon.x-mark variant="micro" aria-hidden="true" /></button>
                </li>
            @endforeach
        </ul>
    @endif
</form>
