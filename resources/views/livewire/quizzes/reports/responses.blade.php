<div>
    @include('livewire.quizzes.reports.header')

    @include('livewire.quizzes.reports.filters', ['switches' => ['showText' => __('Question text'), 'showResponse' => __('Response'), 'showRight' => __('Right answer')]])

    @if ($people->isEmpty())
        <x-empty-state icon="clipboard-document-list" :title="__('No attempts to show')">
            {{ $who === 'with' && $state === '' ? __('Attempts appear here as soon as a student starts the quiz.') : __('Change what to include in the report to see others.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Responses')">
            <x-slot:head>
                @include('livewire.quizzes.reports.person-head')
                @foreach ($questions as $question)
                    @foreach ($parts as $label)
                        <th scope="col" title="{{ $question['name'] }}">{{ str_replace(':number', $question['number'], $label) }}</th>
                    @endforeach
                @endforeach
            </x-slot:head>

            @foreach ($people as $person)
                @php
                    $attempt = $attempts->get($person->attempt_id);
                    $answers = $attempt?->answers->keyBy('slot');
                @endphp
                <tr wire:key="row-{{ $person->id }}-{{ $person->attempt_id }}">
                    @include('livewire.quizzes.reports.person-cells')
                    @foreach ($questions as $slot => $question)
                        @foreach ($parts as $part => $label)
                            <td class="min-w-40 wrap-anywhere">{{ Str::limit($cell($part, $answers?->get($slot)), 300) ?: '–' }}</td>
                        @endforeach
                    @endforeach
                </tr>
            @endforeach
        </x-table>

        <div class="mt-4"><flux:pagination :paginator="$people" /></div>
    @endif
</div>
