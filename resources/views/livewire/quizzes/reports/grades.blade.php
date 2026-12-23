@use('App\Quizzes\Taking\Progress')
@php $showQuestions = in_array('questions', $columns, true); @endphp

<div>
    @include('livewire.quizzes.reports.header')
    @include('livewire.quizzes.reports.filters', ['more' => ['questions' => __('Marks for each question')]])

    @if ($regraded)
        <section aria-labelledby="regrade-heading" class="mb-5 space-y-3 rounded-md border border-line bg-surface p-4">
            <h3 id="regrade-heading" class="text-lg font-bold">{{ $regraded['saved'] ? __('Regrade finished') : __('Dry run: nothing is saved yet') }}</h3>
            @if ($regraded['rows'] === [])
                <p role="status">{{ $regraded['saved'] ? __('No mark changed.') : __('No mark would change.') }}</p>
            @else
                <p role="status">{{ trans_choice($regraded['saved'] ? '{1}1 mark changed.|[2,*]:count marks changed.' : '{1}1 mark would change.|[2,*]:count marks would change.', $regraded['count']) }}</p>
                <x-table :aria-label="__('Changed marks')">
                    <x-slot:head>
                        <th scope="col">{{ __('Name') }}</th>
                        <th scope="col">{{ __('Attempt') }}</th>
                        <th scope="col">{{ __('Question') }}</th>
                        <th scope="col">{{ __('Old mark') }}</th>
                        <th scope="col">{{ __('New mark') }}</th>
                    </x-slot:head>
                    @foreach ($regraded['rows'] as $row)
                        <tr wire:key="change-{{ $loop->index }}">
                            <th scope="row">{{ $row['name'] }}</th>
                            <td>{{ $row['number'] }}</td>
                            <td>{{ $row['question'] }}</td>
                            <td>{{ $row['from'] === null ? __('None') : number_format($row['from'], $quiz->markDecimals()) }}</td>
                            <td>{{ $row['to'] === null ? __('None') : number_format($row['to'], $quiz->markDecimals()) }}</td>
                        </tr>
                    @endforeach
                </x-table>
                @if ($regraded['count'] > count($regraded['rows']))
                    <p class="text-sm text-muted">{{ __('The list shows the first :count.', ['count' => count($regraded['rows'])]) }}</p>
                @endif
            @endif
        </section>
    @endif

    @if ($canChange && $people->isNotEmpty())
        <div class="mb-4 flex flex-wrap gap-2">
            <flux:button wire:click="regrade(true, true)" wire:confirm="{{ __('Regrade every finished attempt with the questions as they are now? Marks given by a person stay.') }}">{{ __('Regrade all') }}</flux:button>
            <flux:button wire:click="regrade(false, true)">{{ __('Dry run of a full regrade') }}</flux:button>
        </div>
    @endif

    @if ($people->isEmpty())
        <x-empty-state icon="clipboard-document-list" :title="__('No attempts to show')">
            {{ $who === 'with' && $state === '' ? __('Attempts appear here as soon as a student starts the quiz.') : __('Change what to include in the report to see others.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Grades')">
            <x-slot:head>
                @if ($canChange)
                    <th scope="col" class="w-10">
                        <input type="checkbox" class="size-4" aria-label="{{ __('Select every attempt on this page') }}" @checked($attempts->isNotEmpty() && array_diff($attempts->modelKeys(), $selected) === []) wire:key="page-{{ $people->currentPage() }}-{{ count($selected) }}" x-on:change="$wire.selectPage($event.target.checked)">
                    </th>
                @endif
                @include('livewire.quizzes.reports.person-head')
                @if ($showQuestions)
                    @foreach ($questions as $question)
                        <th scope="col" class="whitespace-nowrap" title="{{ $question['name'] }}">{{ __('Q. :number', ['number' => $question['number']]) }}<span class="block text-sm font-normal">/{{ number_format($question['max'], $quiz->markDecimals()) }}</span></th>
                    @endforeach
                @endif
            </x-slot:head>

            @foreach ($people as $person)
                @php
                    $attempt = $attempts->get($person->attempt_id);
                    $answers = $marksOf($attempt);
                @endphp
                <tr wire:key="row-{{ $person->id }}-{{ $person->attempt_id }}">
                    @if ($canChange)
                        <td>
                            @if ($attempt)
                                <input type="checkbox" class="size-4" wire:model.live="selected" value="{{ $attempt->id }}" aria-label="{{ __('Select attempt :number of :name', ['number' => $attempt->number, 'name' => $person->name]) }}">
                            @endif
                        </td>
                    @endif
                    @include('livewire.quizzes.reports.person-cells')
                    @if ($showQuestions)
                        @foreach ($questions as $slot => $question)
                            @php $answer = $answers->get($slot); @endphp
                            <td class="whitespace-nowrap">
                                @if ($answer === null)
                                    –
                                @else
                                    @php [$words, $icon] = Progress::describe($answer->state ?? 'answered', $attempt->status); @endphp
                                    <a href="{{ route('quizzes.review', $attempt) }}#question-{{ $answer->id }}" class="inline-flex items-center gap-1 text-accent-content hover:underline" title="{{ $words }}">
                                        @if ($icon)<flux:icon :name="$icon" variant="micro" class="size-4" aria-hidden="true" />@endif
                                        {{ $answer->points === null ? __('Requires grading') : number_format((float) $answer->points, $quiz->markDecimals()) }}
                                        @if ($answer->points !== null)<span class="sr-only">{{ $words }}</span>@endif
                                    </a>
                                @endif
                            </td>
                        @endforeach
                    @endif
                </tr>
            @endforeach

            @if ($average['count'] > 0)
                <tr class="font-bold" wire:key="average">
                    @if ($canChange) <td></td> @endif
                    <th scope="row" colspan="{{ 1 + count(array_intersect($columns, ['email', 'state', 'started', 'completed', 'duration'])) }}">
                        {{ __('Overall average') }} <span class="font-normal">({{ trans_choice('{1}1 marked attempt|[2,*]:count marked attempts', $average['count']) }})</span>
                    </th>
                    @if (in_array('grade', $columns, true)) <td>{{ number_format($average['grade'], $quiz->decimals_grade) }}</td> @endif
                    @if ($showQuestions)
                        @foreach ($questions as $slot => $question)
                            <td>{{ isset($average['questions'][$slot]) ? number_format($average['questions'][$slot], $quiz->markDecimals()) : '–' }}</td>
                        @endforeach
                    @endif
                </tr>
            @endif
        </x-table>

        <div class="mt-4"><flux:pagination :paginator="$people" /></div>

        @if ($average['count'] > 0)
            @include('livewire.quizzes.reports.bars', [
                'heading' => __('Marked attempts by grade'),
                'rows' => array_map(fn (int $count, int $range) => [
                    __(':from to :to', ['from' => number_format($range * $maximum / 10, $quiz->decimals_grade), 'to' => number_format(($range + 1) * $maximum / 10, $quiz->decimals_grade)]),
                    (string) $count,
                    100 * $count / max($average['ranges']),
                ], $average['ranges'], array_keys($average['ranges'])),
            ])
        @endif

        @if ($canChange)
            <x-sticky-footer>
                <div class="flex flex-wrap items-center gap-2">
                    <p role="status" class="me-2">{{ trans_choice('{0}No attempt selected|{1}1 attempt selected|[2,*]:count attempts selected', count($selected)) }}</p>
                    <flux:button wire:click="regrade(true)" :disabled="$selected === []">{{ __('Regrade selected attempts') }}</flux:button>
                    <flux:button wire:click="regrade" :disabled="$selected === []">{{ __('Dry run') }}</flux:button>
                    <flux:modal.trigger name="delete-attempts">
                        <flux:button variant="danger" :disabled="$selected === []">{{ __('Delete selected attempts') }}</flux:button>
                    </flux:modal.trigger>
                </div>
            </x-sticky-footer>

            <flux:modal name="delete-attempts" class="max-w-lg">
                {{-- Flux puts attributes on the wrapper, so name the dialog itself here. --}}
                <h2 id="delete-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'delete-heading')" class="text-xl font-bold">{{ trans_choice('{1}Delete 1 attempt?|[0,*]Delete :count attempts?', count($selected)) }}</h2>
                <p class="mt-3">{{ __('The answers, marks and comments in them are gone for good. The grades follow from the attempts that are left.') }}</p>
                <div class="mt-6 flex flex-wrap justify-end gap-2">
                    <flux:modal.close>
                        <flux:button>{{ __('Cancel') }}</flux:button>
                    </flux:modal.close>
                    <flux:button variant="danger" wire:click="deleteSelected">{{ __('Delete') }}</flux:button>
                </div>
            </flux:modal>
        @endif
    @endif
</div>
