@use('App\Enums\AttemptStatus')
@use('App\Quizzes\Taking\Progress')
@php
    $marks = $quiz->markDecimals();
    $grades = $quiz->decimals_grade;
    $back = $mine ? route('activities.show', $activity) : route('quizzes.reports', $activity);
@endphp

<div x-data x-on:page-shown.window="$nextTick(() => { let target = document.getElementById(location.hash.slice(1)) ?? $refs.first; target.focus(); target.scrollIntoView(); history.replaceState(null, '', location.pathname); })">
    <x-page-header
        :title="$activity->title"
        :breadcrumbs="[
            ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
            ['label' => $activity->title, 'url' => route('activities.show', $activity)],
            ['label' => __('Attempt :number', ['number' => $attempt->number]), 'url' => null],
        ]"
    >
        @unless ($mine)
            <p>{{ __('Attempt by :name', ['name' => $attempt->user->name]) }}</p>
        @endunless
    </x-page-header>

    @if (session('quiz-status'))
        <x-alert tone="info" class="mb-4">{{ session('quiz-status') }}</x-alert>
    @endif

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
        @component('livewire.quizzes.taking.partials.panel', [
            'answers' => $answers,
            'attempt' => $attempt,
            'numbers' => $numbers,
            'show' => $show,
            'current' => $paged ? $pages[$page - 1] : null,
            'link' => fn ($answer) => "#question-{$answer->id}",
            'click' => fn ($answer) => $paged && $answer->page !== $pages[$page - 1] ? 'goTo('.($pages->search($answer->page) + 1).')' : null,
        ])
            @slot('after')
                @if ($pages->count() > 1)
                    <button type="button" wire:click="switchPaging" class="block rounded-sm text-start text-accent-content hover:underline">
                        {{ $paged ? __('Show all questions on one page') : __('Show one page at a time') }}
                    </button>
                @endif
                <a href="{{ $back }}" wire:navigate class="mt-1 block text-accent-content hover:underline">{{ __('Finish review') }}</a>
            @endslot
        @endcomponent

        <div class="min-w-0 scroll-mt-32 space-y-5 outline-none" x-ref="first" tabindex="-1">
            <div class="overflow-hidden rounded-md border border-line bg-surface">
                <table class="data-table">
                    <caption class="sr-only">{{ __('About this attempt') }}</caption>
                    <tbody class="[&_th]:w-1/3 [&_th]:font-bold!">
                        <tr><th scope="row">{{ __('Started on') }}</th><td><x-datetime :value="$attempt->started_at" /></td></tr>
                        <tr>
                            <th scope="row">{{ __('State') }}</th>
                            <td>{{ match ($attempt->status) {
                                AttemptStatus::InProgress => __('Still in progress'),
                                AttemptStatus::Abandoned => __('Never submitted'),
                                default => __('Finished'),
                            } }}</td>
                        </tr>
                        @if ($attempt->submitted_at)
                            <tr>
                                <th scope="row">{{ __('Completed on') }}</th>
                                <td><x-datetime :value="$attempt->submitted_at" /> @if ($late)<x-badge tone="warning">{{ __('Overdue') }}</x-badge>@endif</td>
                            </tr>
                            <tr>
                                <th scope="row">{{ __('Time taken') }}</th>
                                <td>{{ Progress::duration($attempt) }} @if ($overLimit)<x-badge tone="warning">{{ __('Over the time limit') }}</x-badge>@endif</td>
                            </tr>
                        @endif
                        @if ($show['marks'] && $share !== null)
                            <tr><th scope="row">{{ __('Marks') }}</th><td>{{ number_format((float) $answers->sum('points'), $marks) }}/{{ number_format($total, $marks) }}</td></tr>
                            <tr>
                                <th scope="row">{{ __('Grade') }}</th>
                                <td>{{ __(':grade out of :max', ['grade' => number_format($share * $maximum, $grades), 'max' => number_format($maximum, $grades)]) }} (<strong>{{ round($share * 100, $grades) }}%</strong>)</td>
                            </tr>
                        @elseif ($show['marks'] && $attempt->status === AttemptStatus::Submitted)
                            <tr><th scope="row">{{ __('Grade') }}</th><td>{{ __('Not yet graded') }}</td></tr>
                        @endif
                        @if ($overall)
                            <tr><th scope="row">{{ __('Feedback') }}</th><td><x-markdown :text="$overall" /></td></tr>
                        @endif
                    </tbody>
                </table>
            </div>

            @foreach ($visible as $answer)
                @component('livewire.quizzes.taking.partials.block', [
                    'answer' => $answer,
                    'quiz' => $quiz,
                    'number' => $numbers[$answer->id],
                    'words' => Progress::describe(Progress::state($answer, $show), $attempt->status)[0],
                    'show' => $show,
                    'points' => $answer->points,
                    'flag' => 'mark',
                ])
                    @include('livewire.quizzes.question.review', ['question' => $answer->question, 'response' => $answer->response, 'key' => $answer->answer_key, 'mine' => $mine])

                    {{-- A marker's comment talks about the mark, so it follows the same switch. --}}
                    @if (filled($answer->feedback) && $show['marks'])
                        <div class="mt-4 rounded-md border border-line bg-surface px-4 py-3">
                            <h4 class="font-bold">{{ __('Comment') }}</h4>
                            <x-markdown class="mt-1" :text="$answer->feedback" />
                        </div>
                    @endif

                    @if ($canMark && ! Progress::isInformation($answer))
                        <button type="button" wire:click="openMark({{ $answer->id }})" class="mt-4 rounded-sm text-accent-content hover:underline">
                            {{ __('Make comment or override mark') }}<span class="sr-only"> {{ __('for question :number', ['number' => $numbers[$answer->id]]) }}</span>
                        </button>
                    @endif
                @endcomponent
            @endforeach

            <div class="flex flex-wrap justify-end gap-2">
                @if ($paged && $page > 1)
                    <flux:button wire:click="goTo({{ $page - 1 }})">{{ __('Previous page') }}</flux:button>
                @endif
                @if ($paged && $page < $pages->count())
                    <flux:button wire:click="goTo({{ $page + 1 }})">{{ __('Next page') }}</flux:button>
                @endif
                <flux:button variant="primary" :href="$back" wire:navigate>{{ __('Finish review') }}</flux:button>
            </div>
        </div>
    </div>

    @if ($canMark)
        @php $chosen = $marking ? $answers->find($marking) : null; @endphp
        <flux:modal name="mark-answer" class="w-full max-w-lg">
            <form wire:submit="saveMark" class="space-y-4">
                {{-- Flux puts attributes on the wrapper, so name the dialog itself here. --}}
                <h2 id="mark-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'mark-heading')" class="text-xl font-bold">{{ __('Make comment or override mark') }}</h2>
                <flux:textarea wire:model="comment" rows="5" :label="__('Comment')" />
                <flux:input
                    wire:model="points"
                    inputmode="decimal"
                    class="max-w-40"
                    :label="__('Mark out of :max', ['max' => (float) $chosen?->max_points])"
                    :description:trailing="$chosen?->question['type'] === 'essay' ? null : __('Clear it to go back to the automatic mark.')"
                />
                <div class="flex flex-wrap justify-end gap-2">
                    <flux:modal.close>
                        <flux:button>{{ __('Cancel') }}</flux:button>
                    </flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endif
</div>
