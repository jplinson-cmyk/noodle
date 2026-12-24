@use('Addons\Wordgames\Round')
@php
    $lights = trans_choice('{0} No lights left|{1} One light left|[2,*] :count lights left', $round['lights']);
    $decided = $round['right'] !== null;
@endphp

{{-- A letter on the keyboard works too, while the focus is in the game. --}}
<div class="space-y-5" wire:key="word-{{ $round['at'] }}"
    @unless ($decided)
        x-on:keydown="if (! $event.ctrlKey && ! $event.metaKey && ! $event.altKey && @js(array_column($round['letters'], 'letter')).includes($event.key.normalize().toLowerCase())) $wire.letter({{ $round['at'] }}, $event.key.normalize().toLowerCase())"
    @endunless>
    <h2 @unless ($decided) data-turn @endunless tabindex="-1" class="wrap-anywhere">
        <span class="block text-sm text-muted">{{ __('Word :n of :count', ['n' => $round['at'] + 1, 'count' => $round['count']]) }}</span>
        <span class="text-xl/7 font-bold">{{ $round['clue'] }}</span>
    </h2>

    <div aria-hidden="true" class="flex flex-wrap items-center gap-1">
        @for ($i = 0; $i < Round::LIGHTS; $i++)
            @if ($i < $round['lights'])
                <flux:icon.light-bulb variant="solid" class="text-accent-content" />
            @else
                <flux:icon.light-bulb class="text-line-strong opacity-60" />
            @endif
        @endfor
        <span class="ms-2 text-sm text-muted">{{ $lights }}</span>
    </div>

    <p aria-hidden="true" class="flex flex-wrap gap-x-1 gap-y-2 text-2xl font-bold">
        @foreach ($round['signs'] as $sign)
            @if ($sign !== null && trim($sign) === '')
                <span class="w-4"></span>
            @else
                <span class="flex h-10 min-w-7 items-center justify-center border-b-2 border-line-strong">{{ $sign }}</span>
            @endif
        @endforeach
    </p>

    <div role="status" id="said" class="space-y-2">
        @if ($round['right'] === true)
            <x-alert role="none" tone="success">{{ __('Right! The word is ":word".', ['word' => implode('', $round['signs'])]) }}</x-alert>
        @elseif ($round['right'] === false)
            <x-alert role="none" tone="danger">{{ __('All lights are out. The word was ":word".', ['word' => implode('', $round['signs'])]) }}</x-alert>
        @else
            <p>
                @if ($round['last'])
                    {{ $round['last']['right'] ? __('":letter" is in the word.', $round['last']) : __('":letter" is not in the word.', $round['last']) }}
                @endif
                <span class="sr-only">
                    {{ $lights }}.
                    {{ __('The word so far: :signs', ['signs' => implode(' ', array_map(fn (?string $sign) => $sign ?? __('blank'), $round['signs']))]) }}
                </span>
            </p>
        @endif
    </div>

    @if ($decided)
        <flux:button data-turn variant="primary" wire:click="next({{ $round['at'] }})" aria-describedby="said">{{ __('Next word') }}</flux:button>
    @else
        <div role="group" aria-label="{{ __('Letters') }}" class="grid grid-cols-7 gap-1 sm:grid-cols-9">
            @foreach ($round['letters'] as $key)
                {{-- One that was tried stays in reach, so the focus does not jump away. --}}
                <button type="button" wire:key="letter-{{ $key['letter'] }}" wire:click="letter({{ $round['at'] }}, @js($key['letter']))" aria-disabled="{{ $key['right'] === null ? 'false' : 'true' }}"
                    aria-label="{{ match ($key['right']) { null => $key['letter'], true => __(':letter, is in the word', $key), false => __(':letter, is not in the word', $key) } }}"
                    @class([
                        'flex min-h-11 items-center justify-center gap-0.5 rounded-sm border text-lg font-semibold',
                        match ($key['right']) {
                            null => 'border-line-strong bg-surface hover:bg-accent-soft',
                            true => 'cursor-default border-success-line bg-success-soft text-success',
                            false => 'cursor-default border-line bg-sunk-strong text-muted line-through',
                        },
                    ])>
                    {{ $key['letter'] }}
                    @if ($key['right'])
                        <flux:icon.check variant="micro" class="size-3" aria-hidden="true" />
                    @endif
                </button>
            @endforeach
        </div>
    @endif
</div>
