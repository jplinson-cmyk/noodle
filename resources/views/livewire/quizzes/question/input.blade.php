{{--
    One question to answer, for an attempt or a preview.
    question: the snapshot (never the key). model: the property to bind, such as responses.5. uid: unique on the page. locked: no more changes.
--}}
@use('App\Models\QuizAnswer')
@use('App\Quizzes\EssayFiles')
@php
    $locked ??= false;
    $type = $question['type'];
    $labelledBy = "prompt-{$uid}";
    $describedBy = "hint-{$uid} error-{$uid}";
    $format = $question['format'] ?? 'plain';
    $hasEditor = in_array($format, ['editor', 'editor_files'], true) && ! $locked;
    $gapped = in_array($type, ['gap_select', 'cloze'], true);
    $menu = 'rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-ink disabled:opacity-70';
    $label = fn (int $index) => match ($question['numbering'] ?? 'none') {
        'abc' => chr(97 + $index % 26).'. ',
        'ABCD' => chr(65 + $index % 26).'. ',
        '123' => ($index + 1).'. ',
        default => '',
    };
    $hint = ($question['instructions'] ?? true) ? match ($type) {
        'single_choice', 'true_false' => __('Choose one.'),
        'multiple_choice' => __('Choose all that apply.'),
        'short_answer' => __('Type a short answer.'),
        'numeric' => match ($question['unit_input'] ?? null) {
            'text' => __('Type a number and its unit, such as 3.14 m.'),
            'select' => __('Type a number and choose its unit.'),
            default => __('Type a number, such as 3.14.'),
        },
        'essay' => $format === 'none' ? __('Add your answer as a file. A person marks this question.') : __('Write your answer. A person marks this question.'),
        'matching' => __('Choose an answer for each item.'),
        'ordering' => __('Use the arrows to put the items in order, first at the top.'),
        'gap_select' => __('Choose a word for each gap.'),
        'cloze' => __('Fill in each gap.'),
        default => null,
    } : null;
@endphp

<div>
    @if ($gapped)
        @php $gaps = array_column($question['gaps'], null, 'id'); @endphp
        <div id="prompt-{{ $uid }}" class="reading leading-10!">{{ \App\Quizzes\Responses::fillGaps(\App\Support\Markdown::render($question['prompt']), fn (string $id) => isset($gaps[$id])
            ? view('livewire.quizzes.question.gap', ['gap' => $gaps[$id], 'model' => "{$model}.{$id}", 'locked' => $locked, 'menu' => $menu])->render()
            : "[[{$id}]]") }}</div>
    @else
        <x-markdown id="prompt-{{ $uid }}" :text="$question['prompt']" />
    @endif

    <div class="mt-4">
        @if ($hint)
            <p id="hint-{{ $uid }}" class="mb-2 text-sm text-muted">{{ $hint }}</p>
        @endif

        @switch($type)
            @case('single_choice')
            @case('true_false')
                <flux:radio.group wire:model.live="{{ $model }}" :disabled="$locked" :aria-labelledby="$labelledBy" :aria-describedby="$describedBy">
                    @foreach ($question['options'] as $option)
                        <flux:radio :value="$option['id']" :label="$label($loop->index).$option['text']" wire:key="{{ $uid }}-{{ $option['id'] }}" />
                    @endforeach
                </flux:radio.group>
                @break

            @case('multiple_choice')
                <flux:checkbox.group role="group" wire:model.live="{{ $model }}" :disabled="$locked" :aria-labelledby="$labelledBy" :aria-describedby="$describedBy">
                    @foreach ($question['options'] as $option)
                        <flux:checkbox :value="$option['id']" :label="$label($loop->index).$option['text']" wire:key="{{ $uid }}-{{ $option['id'] }}" />
                    @endforeach
                </flux:checkbox.group>
                @break

            @case('short_answer')
                <flux:input wire:model.live.debounce.500ms="{{ $model }}" class="max-w-md" autocomplete="off" :readonly="$locked" :aria-labelledby="$labelledBy" :aria-describedby="$describedBy" />
                @break

            @case('numeric')
                @if (($question['unit_input'] ?? null) === 'select')
                    <div class="flex flex-wrap items-center gap-2" role="group" aria-labelledby="{{ $labelledBy }}">
                        <input type="text" inputmode="decimal" autocomplete="off" wire:model.live.debounce.500ms="{{ $model }}.text" class="{{ $menu }} w-40" @readonly($locked) aria-label="{{ __('Number') }}" aria-describedby="{{ $describedBy }}">
                        <select wire:model.live="{{ $model }}.unit" class="{{ $menu }}" @disabled($locked) aria-label="{{ __('Unit') }}">
                            <option value="">{{ __('Choose a unit') }}</option>
                            @foreach ($question['units'] as $unit)
                                <option value="{{ $unit }}">{{ $unit }}</option>
                            @endforeach
                        </select>
                    </div>
                @else
                    <flux:input wire:model.live.debounce.500ms="{{ $model }}" class="max-w-md" autocomplete="off" :readonly="$locked" :inputmode="isset($question['unit_input']) ? 'text' : 'decimal'" :aria-labelledby="$labelledBy" :aria-describedby="$describedBy" />
                @endif
                @break

            @case('essay')
                @if ($hasEditor)
                    <x-markdown-editor wire:model.live.debounce.750ms="{{ $model }}" :label="__('Your answer')" :rows="$question['lines'] ?? 10" />
                @elseif ($format !== 'none')
                    <flux:textarea wire:model.live.debounce.750ms="{{ $model }}" :rows="$question['lines'] ?? 10" :readonly="$locked" @class(['font-mono' => $format === 'monospaced']) :aria-labelledby="$labelledBy" :aria-describedby="$describedBy" />
                @endif
                @if (EssayFiles::most($question) > 0 && ! $locked)
                    @if (($answer ?? null) instanceof QuizAnswer)
                        <livewire:quizzes.question.answer-files :answer-id="$answer->id" :text-box="$format === 'editor_files' ? 'markdown-'.str_replace('.', '-', $model) : null" :key="'files-'.$answer->id" />
                    @else
                        <p class="mt-3 text-sm text-muted">{{ EssayFiles::describe($question) }} {{ __('Files can only be added in a real attempt.') }}</p>
                    @endif
                @endif
                @break

            @case('matching')
                <div class="space-y-3" role="group" aria-labelledby="{{ $labelledBy }}">
                    @foreach ($question['stems'] as $stem)
                        <div wire:key="{{ $uid }}-{{ $stem['id'] }}" class="grid gap-x-4 gap-y-1 sm:grid-cols-2 sm:items-center">
                            <label for="match-{{ $uid }}-{{ $stem['id'] }}" class="wrap-anywhere">{{ $stem['text'] }}</label>
                            <select id="match-{{ $uid }}-{{ $stem['id'] }}" wire:model.live="{{ $model }}.{{ $stem['id'] }}" class="{{ $menu }} w-full max-w-full" @disabled($locked) aria-describedby="error-{{ $uid }}">
                                <option value="">{{ __('Choose...') }}</option>
                                @foreach ($question['options'] as $option)
                                    <option value="{{ $option['id'] }}">{{ $option['text'] }}</option>
                                @endforeach
                            </select>
                        </div>
                    @endforeach
                </div>
                @break

            @case('ordering')
                {{-- wire:ignore: the browser holds the order and sends the whole list after each move. --}}
                <div
                    wire:ignore
                    x-data="{
                        items: @js($question['items']),
                        said: '',
                        init() {
                            this.arrange($wire.get(@js($model)));
                            this.$watch(() => $wire.get(@js($model)), (saved) => this.arrange(saved)); // Fill in right answers changes it from outside
                        },
                        arrange(saved) {
                            if (saved?.length) this.items.sort((a, b) => saved.indexOf(a.id) - saved.indexOf(b.id));
                        },
                        shift(index, by) {
                            let to = index + by;
                            if (to < 0 || to >= this.items.length) return;
                            let [item] = this.items.splice(index, 1);
                            this.items.splice(to, 0, item);
                            this.said = @js(__('Place')) + ' ' + (to + 1) + ': ' + item.text;
                            $wire.set(@js($model), this.items.map((item) => item.id));
                            this.$nextTick(() => document.getElementById(@js("order-{$uid}-") + item.id + (by < 0 ? '-up' : '-down'))?.focus());
                        },
                    }"
                >
                    <ol class="space-y-2" aria-labelledby="{{ $labelledBy }}">
                        <template x-for="(item, index) in items" :key="item.id">
                            <li class="flex items-center gap-2 rounded-md border border-line bg-surface p-2">
                                <span class="w-6 shrink-0 text-center text-sm text-muted" x-text="index + 1"></span>
                                <span class="min-w-0 flex-1 wrap-anywhere" x-text="item.text"></span>
                                @unless ($locked)
                                    <button type="button" class="flex size-8 items-center justify-center rounded-sm border border-line-strong aria-disabled:opacity-40" x-bind:id="@js("order-{$uid}-") + item.id + '-up'" x-on:click="shift(index, -1)" x-bind:aria-disabled="index === 0" x-bind:aria-label="@js(__('Move up')) + ': ' + item.text"><flux:icon.arrow-up variant="micro" aria-hidden="true" /></button>
                                    <button type="button" class="flex size-8 items-center justify-center rounded-sm border border-line-strong aria-disabled:opacity-40" x-bind:id="@js("order-{$uid}-") + item.id + '-down'" x-on:click="shift(index, 1)" x-bind:aria-disabled="index === items.length - 1" x-bind:aria-label="@js(__('Move down')) + ': ' + item.text"><flux:icon.arrow-down variant="micro" aria-hidden="true" /></button>
                                @endunless
                            </li>
                        </template>
                    </ol>
                    <p class="sr-only" role="status" x-text="said"></p>
                </div>
                @break
        @endswitch

        @if ($type !== 'essay' || ! $hasEditor)
            <flux:error :name="$model" id="error-{{ $uid }}" />
        @endif
    </div>
</div>
