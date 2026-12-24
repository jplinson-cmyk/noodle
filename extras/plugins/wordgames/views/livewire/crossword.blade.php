@use('Addons\Wordgames\Round')
@php $left = Round::CHECKS - $round['checks']; @endphp

{{-- Typing stays in the browser and is kept on the server now and then. After a check the key is new, and so is all of this. --}}
<div wire:ignore wire:key="crossword-{{ $playId }}-{{ $round['checks'] }}" class="space-y-5" x-data="{
    words: @js($round['words']),
    typed: @js($round['typed']),
    now: Math.max(0, @js($round['words']).findIndex(word => ! word.right)),
    timers: {},
    busy: false,
    letters(i) {
        return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(this.typed[i].normalize()), part => part.segment).filter(sign => /^[\p{L}\p{N}]/u.test(sign));
    },
    at(cell) {
        const [i, n] = cell.find(([i]) => i === this.now) ?? [];
        return (i === undefined ? undefined : this.letters(i)[n]) ?? cell.map(([i, n]) => this.letters(i)[n]).find(letter => letter) ?? '';
    },
    crossing() {
        return @js(array_column($round['cells'], 'words')).filter(cell => cell.length > 1 && cell.some(([i]) => i === this.now)).map(cell => {
            const [other, place] = cell.find(([i]) => i !== this.now);
            return { place: cell.find(([i]) => i === this.now)[1] + 1, letter: this.letters(other)[place] };
        }).filter(known => known.letter).sort((a, b) => a.place - b.place)
            .map(known => @js(__('letter :place is :letter')).replace(':place', known.place).replace(':letter', known.letter)).join(', ');
    },
    name(i) {
        const word = this.words[i];
        return (word.across ? @js(__(':number across')) : @js(__(':number down'))).replace(':number', word.number);
    },
    go(i) {
        this.now = (i + this.words.length) % this.words.length;
        this.$refs.answer.focus();
    },
    type(text) {
        const i = this.now;
        this.typed[i] = text;
        clearTimeout(this.timers[i]);
        this.timers[i] = setTimeout(() => $wire.type(i, this.typed[i]), 500);
    },
    check() {
        if (this.busy || (this.typed.some((text, i) => this.letters(i).length < this.words[i].count) && ! confirm(@js(__('Some words are not complete yet. Check them anyway?'))))) {
            return;
        }

        this.busy = true;
        Object.values(this.timers).forEach(clearTimeout);
        $wire.check({{ $round['checks'] }}, this.typed).finally(() => this.busy = false);
    },
}">
    <h2 data-turn tabindex="-1" class="text-xl/7 font-bold">
        @if ($round['checks'])
            {{ trans_choice('{0} None of the :all words is right yet|{1} One of the :all words is right|[2,*] :count of the :all words are right', $round['done'], ['all' => $round['count']]) }}
        @else
            {{ __('Fill in the :count words', ['count' => $round['count']]) }}
        @endif
    </h2>

    <div class="space-y-2">
        <label for="answer" aria-live="polite" class="block wrap-anywhere">
            <span class="block text-sm text-muted"><span x-text="name(now)"></span>, {{ __('letters:') }} <span x-text="words[now].parts"></span></span>
            <span class="font-semibold" x-text="words[now].clue"></span>
        </label>
        <div class="flex items-center gap-2">
            <flux:button square icon="chevron-left" x-on:click="go(now - 1)" class="size-11! shrink-0" :aria-label="__('Previous word')" />
            <input id="answer" x-ref="answer" type="text" maxlength="60" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" aria-describedby="known"
                x-bind:value="typed[now]" x-bind:readonly="words[now].right" x-on:input="type($event.target.value)" x-on:keydown.enter.prevent="$event.isComposing || go(now + 1)"
                class="h-11 min-w-0 flex-1 rounded-sm border border-line-strong bg-surface px-3 text-lg tracking-widest read-only:border-success-line read-only:bg-success-soft read-only:text-success">
            <flux:button square icon="chevron-right" x-on:click="go(now + 1)" class="size-11! shrink-0" :aria-label="__('Next word')" />
        </div>
        <p id="known" class="min-h-5 text-sm text-muted">
            <span x-show="words[now].right">{{ __('This word is right.') }}</span>
            <span x-show="! words[now].right && crossing()">{{ __('From words that cross it:') }} <span x-text="crossing()"></span></span>
        </p>
    </div>

    {{-- The grid shows what is in the field above, and the lists below say the same in words. --}}
    <div class="overflow-x-auto" aria-hidden="true">
        <div class="grid w-fit gap-px lowercase" style="grid-template-columns: repeat({{ $round['columns'] }}, minmax(1.25rem, 2.25rem))">
            @foreach ($round['cells'] as $cell)
                @php $right = collect($cell['words'])->contains(fn (array $word) => $round['words'][$word[0]]['right']); @endphp
                <div style="grid-column: {{ $cell['x'] + 1 }}; grid-row: {{ $cell['y'] + 1 }}" x-on:click="go((@js($cell['words']).find(([i]) => i !== now) ?? [now])[0])"
                    x-bind:class="@js($cell['words']).some(([i]) => i === now) ? 'border-accent ring-1 ring-accent' : 'border-line-strong'"
                    @class(['relative flex aspect-square cursor-pointer items-center justify-center rounded-xs border text-sm font-bold sm:text-lg', $right ? 'bg-success-soft text-success' : 'bg-surface'])>
                    @if ($cell['number'])
                        <span class="absolute start-0.5 top-0 text-[0.5625rem] leading-3 font-normal">{{ $cell['number'] }}</span>
                    @endif
                    <span x-text="at(@js($cell['words']))"></span>
                </div>
            @endforeach
        </div>
    </div>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <flux:button variant="primary" x-on:click="check()" x-bind:aria-disabled="busy">{{ __('Check my words') }}</flux:button>
        <p class="text-sm text-muted">{{ $left === 1 ? __('This is your last check. The round ends with it.') : __('You can check :count times. The round ends with the last one.', ['count' => $left]) }}</p>
    </div>

    <div class="grid gap-6 md:grid-cols-2">
        @foreach ([[__('Across'), true], [__('Down'), false]] as [$title, $across])
            <div>
                <h3 class="mb-2 font-bold">{{ $title }}</h3>
                <ul class="space-y-1">
                    @foreach ($round['words'] as $i => $word)
                        @continue($word['across'] !== $across)
                        <li>
                            <button type="button" x-on:click="go({{ $i }})" x-bind:aria-current="now === {{ $i }} ? 'true' : null" class="flex min-h-11 w-full items-start gap-2 rounded-sm px-2 py-2 text-start hover:bg-accent-soft aria-[current]:bg-accent-soft aria-[current]:font-semibold">
                                <span class="w-6 shrink-0 tabular-nums">{{ $word['number'] }}.</span>
                                <span class="min-w-0 flex-1 wrap-anywhere">{{ $word['clue'] }} ({{ $word['parts'] }})</span>
                                @if ($word['right'])
                                    <flux:icon.check variant="mini" class="mt-0.5 shrink-0 text-success-strong" aria-hidden="true" /><span class="sr-only">{{ __('right') }}</span>
                                @endif
                            </button>
                        </li>
                    @endforeach
                </ul>
            </div>
        @endforeach
    </div>
</div>
