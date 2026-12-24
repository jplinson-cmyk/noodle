<div class="space-y-6">
    <div>
        @include('livewire.activities.header', ['heading' => __('Members')])
    </div>

    @if ($options->isEmpty())
        @include('groupchoice::empty')
    @else
        <div class="flex flex-wrap items-center justify-between gap-3">
            <p class="text-muted">
                {{ trans_choice('{0} There are no students to show.|{1} :in of 1 student is in a group.|[2,*] :in of :count students are in a group.', $people, ['in' => $people - $waiting->count()]) }}
                @if ($limited)
                    {{ __('You see only people from your own groups. The number of places counts everybody.') }}
                @endif
            </p>
            @if ($people)
                <flux:dropdown align="end">
                    <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
                    <flux:menu>
                        @foreach (['csv', 'xlsx'] as $format)
                            <flux:menu.item wire:click="download('{{ $format }}')">{{ __(App\People\Download::FORMATS[$format]) }}</flux:menu.item>
                        @endforeach
                    </flux:menu>
                </flux:dropdown>
            @endif
        </div>

        <div class="grid items-start gap-4 md:grid-cols-2">
            @if ($waiting->isNotEmpty())
                <x-card class="space-y-3 md:col-span-2">
                    <h3 class="text-lg font-bold">{{ __('Not in a group yet (:count)', ['count' => $waiting->count()]) }}</h3>
                    @include('groupchoice::people', ['people' => $waiting, 'card' => 'waiting', 'label' => __('Not in a group yet')])
                </x-card>
            @endif

            @foreach ($options as $option)
                @php
                    $members = $inside->get($option->group_id, collect());
                    $taken = $option->group->taken;
                    $over = $option->places === null ? 0 : $taken - $option->places;
                @endphp
                <x-card class="space-y-3" wire:key="card-{{ $option->id }}">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <h3 class="min-w-0 text-lg font-bold wrap-anywhere">{{ $option->group->name }}</h3>
                        @if ($over > 0)
                            <x-badge tone="warning"><flux:icon.exclamation-triangle variant="micro" aria-hidden="true" />{{ trans_choice('{1} One person too many|[2,*] :count people too many', $over) }}</x-badge>
                        @elseif ($option->isFull())
                            <x-badge><flux:icon.lock-closed variant="micro" aria-hidden="true" />{{ __('Full') }}</x-badge>
                        @endif
                    </div>
                    <p class="text-sm text-muted">
                        {{ $option->places === null
                            ? trans_choice('{0} Nobody is in it yet|{1} One person is in it|[2,*] :count people are in it', $taken)
                            : trans_choice('{1} :taken of 1 place taken|[0,*] :taken of :count places taken', $option->places, ['taken' => $taken]) }}
                    </p>
                    @if ($members->isNotEmpty())
                        @include('groupchoice::people', ['people' => $members, 'card' => 'option-'.$option->id, 'label' => $option->group->name])
                    @endif
                </x-card>
            @endforeach
        </div>

        @if ($canMove && $people)
            <x-sticky-footer>
                <form wire:submit="move" class="flex w-full flex-wrap items-center gap-2">
                    <p role="status" class="text-sm"><span x-text="$wire.selected.length">{{ count($selected) }}</span> {{ __('selected') }}</p>
                    <div class="min-w-0 flex-1">
                        <flux:select wire:model="moveTo" :aria-label="__('Where the selected people go')">
                            <option value="">{{ __('Put them in...') }}</option>
                            @foreach ($options as $option)
                                <option value="{{ $option->id }}">{{ $option->group->name }}{{ $option->isFull() ? ' ('.__('Full').')' : '' }}</option>
                            @endforeach
                            <option value="none">{{ __('No group') }}</option>
                        </flux:select>
                    </div>
                    <flux:button type="submit" variant="primary">{{ __('Move') }}</flux:button>
                    @if ($errors->hasAny(['selected', 'moveTo']))
                        <p role="alert" class="w-full text-sm text-danger">{{ $errors->first('selected') ?: $errors->first('moveTo') }}</p>
                    @endif
                </form>
            </x-sticky-footer>
        @endif
    @endif
</div>
