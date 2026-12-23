{{--
    One answered question, read only.
    question, response: from the answer. key: the answer key, or null when nothing of it may be shown. show: App\Quizzes\ReviewOptions::for(). mine: the reader gave this answer.
    Everything the key holds is printed only when its own switch is on.
--}}
@use('App\Quizzes\AnswerMarker')
@use('App\Quizzes\Responses')
@php
    $mine ??= true;
    $type = $question['type'];
    $selected = $response['selected'] ?? [];
    $showAnswer = $key !== null && $show['answer'];
    $showCorrect = $key !== null && $show['correct'];
    $blank = AnswerMarker::isBlank($response);
    $feedback = $key !== null && $show['specific'] ? AnswerMarker::feedback($question, $key, $response) : [];
    $right = $showAnswer && ! in_array($type, ['single_choice', 'multiple_choice', 'true_false', 'essay', 'description'], true) ? AnswerMarker::rightAnswer($question, $key) : '';
    $given = $mine ? __('Your answer') : __('Their answer');
    // Right and wrong are said in words for screen readers, not by colour alone.
    $mark = fn (bool $ok) => $ok
        ? '<span class="font-semibold text-success">&#10003;<span class="sr-only"> '.e(__('Right')).'</span></span>'
        : '<span class="font-semibold text-danger">&#10007;<span class="sr-only"> '.e(__('Wrong')).'</span></span>';
@endphp

<div>
    @if (in_array($type, ['gap_select', 'cloze'], true))
        @php $gaps = array_column($question['gaps'], null, 'id'); @endphp
        <div class="reading leading-10!">{{ Responses::fillGaps(\App\Support\Markdown::render($question['prompt']), function (string $id) use ($gaps, $response, $key, $showCorrect, $mark) {
            if (! isset($gaps[$id])) {
                return "[[{$id}]]";
            }

            $one = ['type' => 'cloze', 'gaps' => [$gaps[$id]]];
            $value = $response['gaps'][$id] ?? null;
            $text = Str::after(AnswerMarker::describe($one, ['gaps' => [$id => $value]]), ': ');

            return '<span class="inline-block max-w-full rounded-sm border border-line-strong bg-surface px-2 py-1 leading-normal">'
                .($text === '' ? '<span class="text-muted">'.e(__('empty')).'</span>' : e($text))
                .($showCorrect ? ' '.$mark(AnswerMarker::gap($gaps[$id], $key['gaps'][$id] ?? [], $value) >= 1) : '').'</span>';
        }) }}</div>
    @else
        <x-markdown :text="$question['prompt']" />
    @endif

    @if ($type !== 'description')
        <div class="mt-4 space-y-3">
            @if ($blank)
                <p class="font-medium text-ink">{{ __('Not answered') }}</p>
            @endif

            @if (in_array($type, ['single_choice', 'multiple_choice', 'true_false'], true))
                <ul class="space-y-2">
                    @foreach ($question['options'] as $option)
                        @php
                            $picked = in_array($option['id'], $selected, true);
                            $isRight = in_array($option['id'], $key['correct'] ?? [], true);
                        @endphp
                        <li class="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2">
                            <span class="wrap-anywhere">{{ $option['text'] }}</span>
                            @if ($picked)
                                <x-badge tone="info">{{ $given }}</x-badge>
                                @if ($showCorrect)
                                    {!! $mark($isRight) !!}
                                @endif
                            @endif
                            @if ($showAnswer && $isRight)
                                <x-badge tone="success">{{ __('Right answer') }}</x-badge>
                            @endif
                        </li>
                    @endforeach
                </ul>
            @elseif ($type === 'matching')
                <ul class="space-y-2">
                    @foreach ($question['stems'] as $stem)
                        @php $picked = $response['pairs'][$stem['id']] ?? null; @endphp
                        <li class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface px-3 py-2">
                            <span class="wrap-anywhere">{{ $stem['text'] }}</span>
                            <span aria-hidden="true">&rarr;</span>
                            <span class="wrap-anywhere">{{ collect($question['options'])->firstWhere('id', $picked)['text'] ?? __('Not answered') }}</span>
                            @if ($showCorrect && $picked !== null)
                                {!! $mark(($key['pairs'][$stem['id']] ?? null) === $picked) !!}
                            @endif
                        </li>
                    @endforeach
                </ul>
            @elseif ($type === 'ordering' && ! $blank)
                <ol class="space-y-2">
                    @foreach ($response['order'] as $place => $id)
                        <li class="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2">
                            <span class="text-sm text-muted">{{ $place + 1 }}</span>
                            <span class="wrap-anywhere">{{ collect($question['items'])->firstWhere('id', $id)['text'] ?? '' }}</span>
                            @if ($showCorrect)
                                {!! $mark(($key['order'][$place] ?? null) === $id) !!}
                            @endif
                        </li>
                    @endforeach
                </ol>
            @elseif ($type === 'essay' && ! $blank)
                <div>
                    <p class="text-sm text-muted">{{ $given }}</p>
                    @if (filled($response['text'] ?? null) && in_array($question['format'] ?? 'plain', ['editor', 'editor_files'], true))
                        <x-markdown class="mt-1 rounded-md border border-line bg-surface p-3" :text="$response['text']" />
                    @elseif (filled($response['text'] ?? null))
                        <p @class(['mt-1 rounded-md border border-line bg-surface p-3 whitespace-pre-wrap wrap-anywhere', 'font-mono' => ($question['format'] ?? '') === 'monospaced'])>{{ $response['text'] }}</p>
                    @endif
                    @if ($response['files'] ?? [])
                        <ul class="mt-2 divide-y divide-line rounded-md border border-line bg-surface" aria-label="{{ __('Files') }}">
                            @foreach ($response['files'] as $file)
                                <li class="flex items-center gap-3 px-3 py-2 text-sm">
                                    <flux:icon.paper-clip variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                                    <a href="{{ \App\Quizzes\EssayFiles::url($file['id']) }}" class="min-w-0 text-accent-content wrap-anywhere hover:underline">{{ $file['name'] }}</a>
                                    <span class="ms-auto shrink-0 text-muted">{{ (new \App\Models\File($file))->sizeLabel() }}</span>
                                </li>
                            @endforeach
                        </ul>
                    @endif
                </div>
            @elseif (in_array($type, ['short_answer', 'numeric'], true) && ! $blank)
                <p class="wrap-anywhere">
                    <span class="text-sm text-muted">{{ $given }}:</span>
                    {{ AnswerMarker::describe($question, $response) }}
                    @if ($showCorrect)
                        {!! $mark(AnswerMarker::fraction($question, $key, $response) >= 1) !!}
                    @endif
                </p>
            @endif

            @if ($feedback || $right !== '' || ($key !== null && $show['general'] && filled($key['explanation'] ?? null)))
                <div class="space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
                    @foreach ($feedback as $line)
                        <x-markdown :text="$line" />
                    @endforeach
                    @if ($show['general'] && filled($key['explanation'] ?? null))
                        <x-markdown :text="$key['explanation']" />
                    @endif
                    @if ($right !== '')
                        <p class="wrap-anywhere"><span class="font-medium">{{ __('The right answer is:') }}</span> {{ $right }}</p>
                    @endif
                </div>
            @endif
        </div>
    @endif
</div>
