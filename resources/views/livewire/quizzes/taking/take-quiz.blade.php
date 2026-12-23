@use('App\Enums\QuestionBehaviour')
@use('App\Quizzes\AnswerMarker')
@use('App\Quizzes\AttemptGrader')
@use('App\Quizzes\Attempts')
@use('App\Quizzes\Taking\Progress')

<div x-data x-on:page-shown.window="$nextTick(() => { let target = document.getElementById(location.hash.slice(1)) ?? $refs.first; target.focus(); target.scrollIntoView(); history.replaceState(null, '', location.pathname); })" x-on:answer-refused.window="document.getElementById(`question-${$event.detail.id}`)?.focus()">
    <x-page-header
        :title="$attempt->activity->title"
        :breadcrumbs="[
            ['label' => $attempt->activity->course->code, 'url' => route('courses.show', $attempt->activity->course)],
            ['label' => $attempt->activity->title, 'url' => route('activities.show', $attempt->activity)],
            ['label' => __('Attempt :number', ['number' => $attempt->number]), 'url' => null],
        ]"
    />

    <p wire:offline role="alert" class="mb-4 rounded-md border border-danger-line bg-danger-soft px-4 py-3 font-medium text-danger">{{ __('You are offline. New answers are not being saved.') }}</p>

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
        @component('livewire.quizzes.taking.partials.panel', [
            'answers' => $this->answers,
            'attempt' => $attempt,
            'numbers' => $numbers,
            'show' => $show,
            'current' => $this->pages[$page - 1] ?? null,
            'link' => fn ($answer) => match (true) {
                $answer->page === ($this->pages[$page - 1] ?? null) => "#question-{$answer->id}",
                $sequential => null,
                default => route('quizzes.attempt', ['attempt' => $attempt, 'page' => array_search($answer->page, $this->pages) + 1])."#question-{$answer->id}",
            },
            'click' => fn ($answer) => $sequential || $answer->page === ($this->pages[$page - 1] ?? null)
                ? null
                : "goTo(".(array_search($answer->page, $this->pages) + 1).')',
        ])
            @slot('before')
                @include('livewire.quizzes.taking.partials.clock')
            @endslot
            @slot('after')
                <button type="button" wire:click="finish" class="rounded-sm text-accent-content hover:underline">{{ __('Finish attempt ...') }}</button>
            @endslot
        @endcomponent

        <div class="min-w-0 scroll-mt-32 space-y-5 outline-none" x-ref="first" tabindex="-1">
            @foreach ($shown as $answer)
                @php
                    $state = Progress::state($answer, $show);
                    $tries = $answer->tries ?? [];
                    $key = $keys[$answer->id] ?? null;
                    $finished = $answer->state !== null && $answer->state !== 'hint';
                    $model = "responses.{$answer->id}";
                    $canCheck = Attempts::canCheck($answer, $attempt->behaviour);
                    // Adaptive questions show what the last check said, for as long as that answer stands.
                    $again = $tries !== [] && $answer->state === null && $attempt->behaviour === QuestionBehaviour::Interactive; // after "Try again"
                    $checked = $tries !== [] && $answer->state === null && ! $again && end($tries)['response'] == $answer->response;
                    $hint = $answer->state === 'hint' ? ($key['hints'][count($tries) - 1] ?? null) : null;
                    $left = __('Tries left: :count', ['count' => count($key['hints'] ?? []) + 1 - count($tries)]);
                @endphp

                @component('livewire.quizzes.taking.partials.block', [
                    'answer' => $answer,
                    'quiz' => $quiz,
                    'number' => $numbers[$answer->id],
                    'words' => $again ? $left : Progress::describe($state, $attempt->status)[0],
                    'show' => $show,
                    'points' => $tries !== [] && $key !== null ? AttemptGrader::points($answer->setAttribute('answer_key', $key), $attempt->behaviour) : null,
                    'flag' => Progress::isInformation($answer) ? null : 'button',
                ])
                    @if ($finished)
                        @include('livewire.quizzes.question.review', ['question' => $answer->question, 'response' => $answer->response, 'key' => $key, 'mine' => true])
                        @unless ($show['correct'] || $show['specific'] || $show['general'] || $show['answer'] || $show['marks'])
                            <p class="mt-3 text-sm text-muted">{{ __('Your answer is checked and can no longer change. The result does not show during the attempt.') }}</p>
                        @endunless
                    @else
                        <div wire:key="input-{{ $answer->id }}-{{ count($tries) }}-{{ $answer->state }}">
                            @include('livewire.quizzes.question.input', ['question' => $answer->question, 'model' => $model, 'uid' => $answer->id, 'locked' => $answer->state === 'hint'])
                        </div>

                        @if ($checked)
                            <div role="status" class="mt-3 space-y-2">
                                @if ($show['correct'])
                                    <p class="font-semibold">{{ Progress::describe($state, $attempt->status)[0] }}</p>
                                @else
                                    <p>{{ __('This answer is checked. You can still change it. The result does not show during the attempt.') }}</p>
                                @endif
                                @if ($show['specific'] && $key)
                                    @foreach (AnswerMarker::feedback($answer->question, $key, $answer->response) as $line)
                                        <x-markdown class="rounded-md border border-warning-line bg-warning-soft px-4 py-3" :text="$line" />
                                    @endforeach
                                @endif
                            </div>
                        @endif

                        @if ($answer->state === 'hint')
                            <div role="status" class="mt-4 space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
                                <p class="font-semibold">{{ __('That is not right yet.') }}</p>
                                @if ($show['specific'])
                                    @foreach (AnswerMarker::feedback($answer->question, $key, $answer->response) as $line)
                                        <x-markdown :text="$line" />
                                    @endforeach
                                @endif
                                @if (filled($hint['text'] ?? null))
                                    <x-markdown :text="$hint['text']" />
                                @endif
                                @if ($hint['count'] ?? false)
                                    <p>{{ __('Right so far: :count', ['count' => AnswerMarker::countRight($answer->question, $key, $answer->response)]) }}</p>
                                @endif
                                <p>{{ $left }}</p>
                                <flux:button wire:click="tryAgain({{ $answer->id }})">{{ __('Try again') }}</flux:button>
                            </div>
                        @elseif ($canCheck)
                            <div class="mt-4">
                                <flux:button wire:click="check({{ $answer->id }})" :aria-label="__('Check question :number', ['number' => $numbers[$answer->id]])">{{ __('Check') }}</flux:button>
                            </div>
                        @endif
                    @endif
                @endcomponent
            @endforeach

            <div class="flex flex-wrap items-center justify-between gap-3">
                <p class="text-sm text-muted">
                    <span wire:dirty.remove wire:target="responses">{{ __('Answers save as you go') }}</span>
                    <span wire:dirty wire:target="responses">{{ __('Saving...') }}</span>
                </p>
                <div class="ms-auto flex flex-wrap gap-2">
                    @if ($page > 1 && ! $sequential)
                        <flux:button wire:click="goTo({{ $page - 1 }})">{{ __('Previous page') }}</flux:button>
                    @endif
                    @if ($last)
                        <flux:button variant="primary" wire:click="finish">{{ __('Finish attempt ...') }}</flux:button>
                    @else
                        <flux:button variant="primary" wire:click="goTo({{ $page + 1 }})">{{ __('Next page') }}</flux:button>
                    @endif
                </div>
            </div>
        </div>
    </div>
</div>
