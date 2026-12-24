{{-- A word and a clue can be picked in any order. The second of the two sends them. --}}
<div class="space-y-5" x-data="{
    word: null,
    clue: null,
    pick(kind, i) {
        this[kind] = this[kind] === i ? null : i;

        if (this.word !== null && this.clue !== null) {
            $wire.pair(this.word, this.clue);
            this.word = this.clue = null;
        }
    },
}">
    <h2 data-turn tabindex="-1">
        <span class="block text-sm text-muted">{{ __(':done of :count pairs found', ['done' => $round['done'], 'count' => $round['count']]) }}</span>
        <span class="text-xl/7 font-bold">{{ __('Choose a word, then its clue') }}</span>
    </h2>

    <div class="gap-6 space-y-5 md:grid md:grid-cols-[2fr_3fr] md:space-y-0">
        {{-- On a phone the words stay in sight above the clues, with what the last try was. --}}
        <div class="max-md:sticky max-md:top-(--topbar) max-md:z-10 max-md:bg-surface max-md:pt-1 max-md:pb-2">
            <div role="status">
                @if ($round['last'])
                    {{-- A new key makes it heard again when it says the same as before. --}}
                    <p wire:key="said-{{ hrtime(true) }}" @class(['mb-2 flex items-start gap-2 font-semibold wrap-anywhere', $round['last']['right'] ? 'text-success' : 'text-danger'])>
                        <flux:icon :name="$round['last']['right'] ? 'check-circle' : 'x-circle'" variant="mini" class="mt-0.5 shrink-0" aria-hidden="true" />
                        {{ $round['last']['right'] ? __('":word" is right.', $round['last']) : __('":word" does not go with that clue. Try again.', $round['last']) }}
                    </p>
                @endif
            </div>
            <h3 class="mb-2 text-sm font-semibold text-muted">{{ __('Words') }}</h3>
            <ul class="flex flex-wrap gap-2 max-md:max-h-40 max-md:overflow-y-auto max-md:p-0.5 md:flex-col">
                @foreach ($round['words'] as $i => $word)
                    <li wire:key="word-{{ $i }}" @class(['max-w-full', 'max-md:order-last' => $word['done']])>
                        @if ($word['done'])
                            <button type="button" aria-disabled="true" class="flex min-h-11 w-full cursor-default items-center gap-2 rounded-sm border border-success-line bg-success-soft px-3 py-2 text-start text-success wrap-anywhere">
                                <flux:icon.check variant="micro" class="shrink-0" aria-hidden="true" />{{ $word['text'] }}<span class="sr-only">: {{ __('found') }}</span>
                            </button>
                        @else
                            <button type="button" x-on:click="pick('word', {{ $i }})" x-bind:aria-pressed="word === {{ $i }}" class="flex min-h-11 w-full items-center rounded-sm border border-line-strong bg-surface px-3 py-2 text-start font-semibold wrap-anywhere hover:bg-accent-soft aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-foreground">{{ $word['text'] }}</button>
                        @endif
                    </li>
                @endforeach
            </ul>
        </div>
        <div>
            <h3 class="mb-2 text-sm font-semibold text-muted">{{ __('Clues') }}</h3>
            <ul class="space-y-2">
                @foreach ($round['clues'] as $i => $clue)
                    <li wire:key="clue-{{ $i }}">
                        @if ($clue['word'] !== null)
                            <button type="button" aria-disabled="true" class="flex min-h-11 w-full cursor-default items-start gap-2 rounded-sm border border-success-line bg-success-soft px-3 py-2 text-start text-success wrap-anywhere">
                                <flux:icon.check variant="micro" class="mt-1 shrink-0" aria-hidden="true" />
                                <span class="min-w-0"><strong>{{ $clue['word'] }}</strong>: {{ $clue['text'] }}</span>
                            </button>
                        @else
                            <button type="button" x-on:click="pick('clue', {{ $i }})" x-bind:aria-pressed="clue === {{ $i }}" class="flex min-h-11 w-full items-center rounded-sm border border-line-strong bg-surface px-3 py-2 text-start wrap-anywhere hover:bg-accent-soft aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-foreground">{{ $clue['text'] }}</button>
                        @endif
                    </li>
                @endforeach
            </ul>
        </div>
    </div>
</div>
