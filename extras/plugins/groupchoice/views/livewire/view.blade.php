<div class="space-y-6">
    @if ($staff && $options->isNotEmpty())
        <p>
            <a href="{{ route('groupchoice.members', $activity) }}" wire:navigate class="text-accent-content underline-offset-4 hover:underline">{{ __('See who is in which group') }}</a>
            <span class="text-muted">{{ trans_choice('{0} |{1} One student still has to choose.|[2,*] :count students still have to choose.', $waiting) }}</span>
        </p>
    @endif

    @error('group')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror

    @if ($mine->isNotEmpty())
        <x-alert tone="success">
            {{ __('You are in :group.', ['group' => $mine->pluck('group.name')->implode(', ')]) }}
            @if ($canChoose)
                {{ __('You can change this while the activity is open.') }}
            @elseif (! $mayChange)
                {{ __('Ask your teacher if you need another group.') }}
            @endif
        </x-alert>
    @elseif ($learner && $options->isNotEmpty())
        <p role="status">
            @if (! $canChoose)
                {{ __('You did not choose a group.') }}
            @elseif ($mayChange)
                {{ __('Choose one group. You can change this while the activity is open.') }}
            @else
                {{ __('Choose one group. You cannot change this afterwards.') }}
            @endif
        </p>
    @endif

    @if ($options->isEmpty())
        @include('groupchoice::empty')
    @else
        <ul class="grid gap-3 sm:grid-cols-2" aria-label="{{ __('Groups') }}">
            @foreach ($options as $option)
                @php
                    $own = $mine->contains($option);
                    $name = $option->group->name;
                @endphp
                <li wire:key="option-{{ $option->id }}" @class(['flex flex-col gap-3 rounded-md border bg-surface p-4', $own ? 'border-accent' : 'border-line'])>
                    <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                            <h2 class="text-lg font-bold wrap-anywhere">{{ $name }}</h2>
                            <p class="text-sm text-muted">
                                {{ $option->places === null
                                    ? trans_choice('{0} Nobody is in it yet|{1} One person is in it|[2,*] :count people are in it', $option->group->taken)
                                    : trans_choice('{0} No places left|{1} One place left|[2,*] :count places left', max(0, $option->places - $option->group->taken)) }}
                            </p>
                        </div>
                        @if ($own)
                            <x-badge tone="success"><flux:icon.check variant="micro" aria-hidden="true" />{{ __('Your group') }}</x-badge>
                        @elseif ($option->isFull())
                            <x-badge><flux:icon.lock-closed variant="micro" aria-hidden="true" />{{ __('Full') }}</x-badge>
                        @endif
                    </div>

                    @if ($names[$option->group_id] ?? [])
                        <details wire:ignore.self>
                            <summary class="cursor-pointer py-2 text-sm text-accent-content">{{ __('Who is in it') }}<span class="sr-only">: {{ $name }}</span></summary>
                            <ul class="mt-2 space-y-1 text-sm">
                                @foreach ($names[$option->group_id] as $member)
                                    <li class="wrap-anywhere">{{ $member }}</li>
                                @endforeach
                            </ul>
                        </details>
                    @endif

                    @if ($canChoose && $own)
                        <flux:button variant="ghost" class="mt-auto w-full" wire:click="leave" :wire:confirm="__('Leave :group? Your place becomes free for somebody else.', ['group' => $name])">{{ __('Leave this group') }}</flux:button>
                    @elseif ($canChoose && ! $option->isFull())
                        <flux:button class="mt-auto w-full" wire:click="choose({{ $option->id }})" :wire:confirm="$mayChange ? null : __('Choose :group? You cannot change this afterwards.', ['group' => $name])">
                            {{ $mine->isEmpty() ? __('Choose this group') : __('Change to this group') }}<span class="sr-only">: {{ $name }}</span>
                        </flux:button>
                    @endif
                </li>
            @endforeach
        </ul>
    @endif
</div>
