<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Responses')])
    @include('livewire.groups.picker')

    <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-muted">{{ trans_choice('{0} Nobody has answered yet.|{1} One person has answered.|[2,*] :count people have answered.', $people) }}</p>
        @if ($people)
            <flux:button icon="arrow-down-tray" :href="route('choices.export', array_filter([$activity, 'group' => $chosen]))">{{ __('Download as CSV') }}</flux:button>
        @endif
    </div>

    <form wire:submit="deleteSelected" wire:confirm="{{ __('Delete the selected responses? This cannot be undone.') }}" class="space-y-4">
        <x-table :aria-label="__('Responses')">
            <x-slot:head>
                <th scope="col">{{ __('Option') }}</th>
                <th scope="col">{{ __('Responses') }}</th>
                <th scope="col">{{ __('People') }}</th>
            </x-slot:head>
            @foreach ($options as $option)
                @php $own = $answers->get($option->id, collect()); @endphp
                <tr wire:key="option-{{ $option->id }}">
                    <th scope="row" class="wrap-anywhere">{{ $option->text }}</th>
                    <td class="tabular-nums whitespace-nowrap">{{ $showLimits && $option->max_answers ? __(':count of :limit', ['count' => $own->count(), 'limit' => $option->max_answers]) : $own->count() }}</td>
                    <td>
                        <ul class="space-y-1">
                            @foreach ($own as $answer)
                                <li wire:key="answer-{{ $answer->id }}">
                                    @if ($canChange)
                                        <flux:checkbox wire:model="selected" :value="(string) $answer->id" :label="$answer->user->name" />
                                    @else
                                        {{ $answer->user->name }}
                                    @endif
                                </li>
                            @endforeach
                        </ul>
                    </td>
                </tr>
            @endforeach
            <tr>
                <th scope="row">{{ __('Not answered yet') }}</th>
                <td class="tabular-nums">{{ $missing->count() }}</td>
                <td class="wrap-anywhere">{{ $missing->pluck('name')->implode(', ') }}</td>
            </tr>
        </x-table>

        @if ($canChange && $people)
            <div class="flex flex-wrap items-end gap-3">
                <flux:select wire:model="moveTo" :label="__('Move the selected responses to')" class="sm:w-72">
                    <flux:select.option value="">{{ __('Choose an option') }}</flux:select.option>
                    @foreach ($options as $option)
                        <flux:select.option :value="$option->id">{{ $option->text }}</flux:select.option>
                    @endforeach
                </flux:select>
                <flux:button wire:click="moveSelected">{{ __('Move selected') }}</flux:button>
                <flux:button type="submit" variant="danger" class="ms-auto">{{ __('Delete selected') }}</flux:button>
            </div>
        @endif
    </form>
</div>
