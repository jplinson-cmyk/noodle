@use('App\Enums\AttemptStatus')
@use('App\Quizzes\Attempts')
@use('App\Support\LocalTime')
@php
    // The activity page prints the dates of the quiz; only this student's own ones are repeated here.
    $ownDate = fn (string $field, $date) => ! $staff && $date && ! ($activity->{$field} && $date->equalTo($activity->{$field}));
    $askFirst = $limits->passwords !== [] || $limits->minutes;
    $showMarks = $shown->contains(fn ($show) => $show['marks']);
    $verb = $attempts->isEmpty() ? __('Attempt quiz') : __('Re-attempt quiz');
@endphp

<div class="space-y-6">
    @if (session('quiz-status'))
        <x-alert tone="info">{{ session('quiz-status') }}</x-alert>
    @endif

    @if ($problem)
        <x-alert tone="warning">{{ $problem }}</x-alert>
    @endif

    @if ($silentCheck)
        <x-alert tone="warning">{{ __('Students can check an answer but see no result. In the settings, under Review options, tick what they may see during the attempt.') }}</x-alert>
    @endif

    @if ($canTake && $limits->overdue() && $attempts->isEmpty())
        <x-alert tone="warning">
            <strong>{{ __('Overdue') }}.</strong>
            {{ __('This quiz was due on :date. You can still attempt it.', ['date' => LocalTime::display($limits->dueAt)]) }}
        </x-alert>
    @endif

    <div>
        @if ($canTake)
            <div class="mb-4">
                @if ($open)
                    <flux:button variant="primary" :href="route('quizzes.attempt', $open)">{{ __('Continue your attempt') }}</flux:button>
                    @if (Attempts::late($open))
                        <p class="mt-2 text-sm text-muted">{{ __('Your time is up. Submit before :time.', ['time' => LocalTime::display(Attempts::deadline($open))]) }}</p>
                    @elseif ($end = Attempts::endsAt($open))
                        <p class="mt-2 text-sm text-muted">{{ __('Ends') }} <x-datetime :value="$end" /></p>
                    @endif
                @elseif ($refusal)
                    <p class="font-medium">{{ $refusal }}</p>
                @elseif ($askFirst)
                    <flux:modal.trigger name="start-attempt">
                        <flux:button variant="primary">{{ $verb }}</flux:button>
                    </flux:modal.trigger>
                @else
                    <flux:button variant="primary" wire:click="start">{{ $verb }}</flux:button>
                @endif
            </div>
        @elseif ($staff && ! $problem)
            <flux:button variant="primary" :href="route('quizzes.preview', $activity)" class="mb-4">{{ __('Preview quiz') }}</flux:button>
        @elseif (! $staff && $limits->notYetOpen())
            <p class="mb-4 font-medium">{{ __('This quiz will open on :date.', ['date' => LocalTime::display($limits->opensAt)]) }}</p>
        @elseif (! $staff && $limits->closed())
            <p class="mb-4 font-medium">{{ __('This quiz closed on :date.', ['date' => LocalTime::display($limits->closesAt)]) }}</p>
        @endif

        <ul class="space-y-1">
            <li>{{ __('Attempts allowed: :count', ['count' => $limits->attempts ?? __('Unlimited')]) }}</li>
            @if ($ownDate('opens_at', $limits->opensAt))
                <li>{{ __('Opens for you on') }} <x-datetime :value="$limits->opensAt" /></li>
            @endif
            @if ($ownDate('due_at', $limits->dueAt))
                <li>{{ __('Due for you on') }} <x-datetime :value="$limits->dueAt" /></li>
            @endif
            @if ($ownDate('closes_at', $limits->closesAt))
                <li>{{ __('Closes for you on') }} <x-datetime :value="$limits->closesAt" /></li>
            @endif
            @if ($limits->minutes)
                <li>{{ trans_choice('Time limit: :count minute|Time limit: :count minutes', $limits->minutes) }}</li>
            @endif
            @if ($limits->attempts !== 1)
                <li>{{ __('Grading method: :method', ['method' => $quiz->grading_method->label()]) }}</li>
            @endif
            @if ($passMark !== null)
                <li>{{ __('Grade to pass: :pass out of :max', ['pass' => number_format((float) $passMark, $quiz->decimals_grade), 'max' => number_format($maximum, $quiz->decimals_grade)]) }}</li>
            @endif
            @if ($limits->passwords !== [])
                <li>{{ __('A password is needed to start.') }}</li>
            @endif
        </ul>

        @if ($staff)
            <p class="mt-4"><a href="{{ route('quizzes.reports', $activity) }}" wire:navigate class="text-accent-content hover:underline">{{ __('Attempts: :count', ['count' => $attemptCount]) }}</a></p>
        @endif
    </div>

    @if ($attempts->isNotEmpty())
        <section aria-labelledby="past-attempts">
            <h2 id="past-attempts" class="mb-3 text-2xl/8 font-bold">{{ __('Your attempts') }}</h2>

            <x-table :aria-label="__('Your attempts')">
                <x-slot:head>
                    <th scope="col">{{ __('Attempt') }}</th>
                    <th scope="col">{{ __('State') }}</th>
                    @if ($showMarks)
                        <th scope="col">{{ __('Marks') }}</th>
                        <th scope="col">{{ __('Grade out of :max', ['max' => number_format($maximum, $quiz->decimals_grade)]) }}</th>
                    @endif
                    <th scope="col">{{ __('Review') }}</th>
                </x-slot:head>

                @foreach ($attempts as $attempt)
                    @php $total = (float) $attempt->answers_sum_max_points; @endphp
                    <tr wire:key="attempt-{{ $attempt->id }}">
                        <td>{{ $attempt->number }}</td>
                        <td>
                            @if ($attempt->status === AttemptStatus::InProgress)
                                {{ __('In progress') }}
                            @elseif ($attempt->status === AttemptStatus::Abandoned)
                                {{ __('Never submitted') }}
                            @else
                                {{ __('Finished') }}
                                <span class="block text-sm text-muted">{{ __('Submitted') }} <x-datetime :value="$attempt->submitted_at" /></span>
                                @if ($limits->dueAt && $attempt->submitted_at?->gt($limits->dueAt))
                                    <x-badge tone="warning">{{ __('Overdue') }}</x-badge>
                                @endif
                            @endif
                        </td>
                        @if ($showMarks)
                            @if ($attempt->status === AttemptStatus::Graded && $shown[$attempt->id]['marks'])
                                <td>{{ number_format((float) $attempt->answers_sum_points, $quiz->markDecimals()) }} / {{ number_format($total, $quiz->markDecimals()) }}</td>
                                <td>{{ $total > 0 ? number_format($attempt->answers_sum_points / $total * $maximum, $quiz->decimals_grade) : '–' }}</td>
                            @else
                                <td colspan="2">{{ $attempt->status === AttemptStatus::Submitted ? __('Not yet graded') : '–' }}</td>
                            @endif
                        @endif
                        <td>
                            @if ($attempt->status !== AttemptStatus::InProgress && $shown[$attempt->id]['attempt'])
                                <a href="{{ route('quizzes.review', $attempt) }}" wire:navigate class="text-accent-content hover:underline">{{ __('Review') }}<span class="sr-only"> {{ __('attempt :number', ['number' => $attempt->number]) }}</span></a>
                            @elseif ($attempt->status !== AttemptStatus::InProgress)
                                <span class="text-muted">{{ __('Not available') }}</span>
                            @endif
                        </td>
                    </tr>
                @endforeach
            </x-table>

            @if ($share !== null)
                <p class="mt-4 text-xl/7 font-bold">
                    {{ $quiz->grading_method->label() }}: {{ number_format($share * $maximum, $quiz->decimals_grade) }} / {{ number_format($maximum, $quiz->decimals_grade) }}
                </p>
            @endif
            @if ($overall)
                <h3 class="mt-4 font-bold">{{ __('Overall feedback') }}</h3>
                <x-markdown class="mt-1" :text="$overall" />
            @endif
        </section>
    @endif

    @if ($canTake && ! $open && ! $refusal && $askFirst)
        <flux:modal name="start-attempt" class="max-w-lg">
            <form wire:submit="start">
                {{-- Flux puts attributes on the wrapper, so name the dialog itself here. --}}
                <h2 id="start-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'start-heading')" class="text-xl font-bold">{{ __('Start attempt') }}</h2>

                @if ($limits->minutes)
                    <p class="mt-3">{{ trans_choice('You have :count minute. The clock starts when you press Start attempt and cannot be paused, so finish before it runs out.|You have :count minutes. The clock starts when you press Start attempt and cannot be paused, so finish before it runs out.', $limits->minutes) }}</p>
                @endif
                @if ($limits->passwords !== [])
                    <p class="mt-3">{{ __('To attempt this quiz you need its password.') }}</p>
                    <div class="mt-3">
                        <flux:input type="password" viewable wire:model="password" :label="__('Quiz password')" autocomplete="off" />
                    </div>
                @endif

                <div class="mt-6 flex flex-wrap justify-end gap-2">
                    <flux:modal.close>
                        <flux:button>{{ __('Cancel') }}</flux:button>
                    </flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Start attempt') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endif
</div>
