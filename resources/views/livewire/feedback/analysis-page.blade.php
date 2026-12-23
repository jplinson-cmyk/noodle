<div>
    @include('livewire.activities.header', ['heading' => __('Analysis')])

    <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
        <dl class="flex gap-10">
            <div><dt class="text-sm text-muted">{{ __('Submitted answers') }}</dt><dd class="text-xl/6 font-bold">{{ $count }}</dd></div>
            <div><dt class="text-sm text-muted">{{ __('Questions') }}</dt><dd class="text-xl/6 font-bold">{{ count($questions) }}</dd></div>
        </dl>
        <div class="flex flex-wrap items-end gap-2">
            @if ($groups->isNotEmpty())
                <flux:select wire:model.live="group" :label="__('Group')">
                    <option value="">{{ __('Everyone') }}</option>
                    @foreach ($groups as $choice)
                        <option value="{{ $choice->id }}">{{ $choice->name }}</option>
                    @endforeach
                </flux:select>
            @endif
            @if ($staff && $count)
                <flux:button icon="arrow-down-tray" :href="route('feedback.export', $activity)">{{ __('Export to CSV') }}</flux:button>
            @endif
        </div>
    </div>

    @if (! $count)
        <x-empty-state icon="chart-bar" :title="$closed ? __('With separate groups, only teachers can read anonymous answers.') : __('No answers yet')" />
    @else
        <ol class="space-y-4">
            @foreach ($questions as $question)
                <li wire:key="question-{{ $question['item']->id }}">
                    <x-card>
                        <div class="flex gap-2 font-bold">
                            @if ($numbered)
                                <span>{{ $loop->iteration }}.</span>
                            @endif
                            <x-markdown :text="$question['item']->prompt" class="min-w-0" />
                        </div>
                        <p class="mt-1 text-sm text-muted">
                            {{ trans_choice(':count answer|:count answers', $question['answered']) }}{{ $question['average'] === null ? '' : ', '.__('average :n', ['n' => number_format($question['average'], 2)]) }}
                        </p>

                        @if ($question['choices'])
                            <ul class="mt-4 space-y-3">
                                @foreach ($question['choices'] as $choice)
                                    <li>
                                        <div class="flex justify-between gap-4 text-sm">
                                            <span class="min-w-0 wrap-anywhere">{{ $choice['value'] === null ? '' : "({$choice['value']}) " }}{{ $choice['text'] }}</span>
                                            <span class="shrink-0 tabular-nums">{{ $choice['count'] }} ({{ number_format($choice['percent'], 0) }}%)</span>
                                        </div>
                                        <div class="mt-1 h-3 overflow-hidden rounded-sm bg-sunk-strong" aria-hidden="true">
                                            <div class="h-full bg-accent" style="width: {{ round($choice['percent'], 1) }}%"></div>
                                        </div>
                                    </li>
                                @endforeach
                            </ul>
                        @elseif ($question['texts'])
                            <ul class="mt-4 max-h-96 divide-y divide-line overflow-y-auto rounded-md border border-line" tabindex="0" aria-label="{{ __('Answers') }}">
                                @foreach ($question['texts'] as $text)
                                    <li class="px-4 py-2 whitespace-pre-line wrap-anywhere">{{ $text }}</li>
                                @endforeach
                            </ul>
                        @endif
                    </x-card>
                </li>
            @endforeach
        </ol>
    @endif
</div>
