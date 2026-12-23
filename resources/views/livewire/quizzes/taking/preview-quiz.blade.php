@use('App\Quizzes\Taking\Progress')

<div x-data x-on:page-shown.window="$nextTick(() => { let target = document.getElementById(location.hash.slice(1)) ?? $refs.first; target.focus(); target.scrollIntoView(); history.replaceState(null, '', location.pathname); })" x-on:answer-refused.window="$nextTick(() => document.getElementById(`question-${$event.detail.id}`)?.focus())">
    <x-page-header :title="$activity->title" :breadcrumbs="[
        ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
        ['label' => $activity->title, 'url' => route('activities.show', $activity)],
        ['label' => __('Preview'), 'url' => null],
    ]" />

    <x-alert tone="info" class="mb-4">{{ __('This is a preview. Nothing you enter is saved, and the time limit, the password and Check are left out.') }}</x-alert>

    <div class="mb-5 flex flex-wrap gap-2">
        <flux:button wire:click="restart">{{ __('Start again') }}</flux:button>
        @unless ($finished)
            <flux:button wire:click="fillIn">{{ __('Fill in right answers') }}</flux:button>
            <flux:button wire:click="finish">{{ __('Submit and finish') }}</flux:button>
        @endunless
        <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Close preview') }}</flux:button>
    </div>

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
        @component('livewire.quizzes.taking.partials.panel', [
            'answers' => $answers,
            'attempt' => $attempt,
            'numbers' => $numbers,
            'show' => $show,
            'current' => $finished ? null : $pages[$page - 1],
            'link' => fn ($answer) => "#question-{$answer->id}",
            'click' => fn ($answer) => $finished || $answer->page === $pages[$page - 1] ? null : 'goTo('.($pages->search($answer->page) + 1).')',
        ])
        @endcomponent

        {{-- The key makes a new try start with fresh fields. --}}
        <div class="min-w-0 scroll-mt-32 space-y-5 outline-none" x-ref="first" tabindex="-1" wire:key="{{ $try }}-{{ $finished ? 'done' : $page }}">
            @if ($finished)
                <p role="status" class="text-xl/7 font-bold">
                    {{ __('Marks: :earned / :total', ['earned' => number_format((float) $earned, $quiz->markDecimals()), 'total' => number_format((float) $total, $quiz->markDecimals())]) }}
                </p>
            @endif

            @foreach ($visible as $question)
                @component('livewire.quizzes.taking.partials.block', [
                    'answer' => $question,
                    'quiz' => $quiz,
                    'number' => $numbers[$question->id],
                    'words' => Progress::describe(Progress::state($question, $show), $status)[0],
                    'show' => $show,
                    'points' => $question->points,
                    'flag' => null,
                ])
                    @if ($finished)
                        @include('livewire.quizzes.question.review', ['question' => $question->question, 'response' => $question->response, 'key' => $question->answer_key, 'mine' => true])
                    @else
                        @include('livewire.quizzes.question.input', ['question' => $question->question, 'model' => "responses.{$question->id}", 'uid' => $question->id])
                    @endif
                @endcomponent
            @endforeach

            @unless ($finished)
                <div class="flex flex-wrap justify-end gap-2">
                    @if ($page > 1)
                        <flux:button wire:click="goTo({{ $page - 1 }})">{{ __('Previous page') }}</flux:button>
                    @endif
                    @if ($last)
                        <flux:button variant="primary" wire:click="finish">{{ __('Submit and finish') }}</flux:button>
                    @else
                        <flux:button variant="primary" wire:click="goTo({{ $page + 1 }})">{{ __('Next page') }}</flux:button>
                    @endif
                </div>
            @endunless
        </div>
    </div>
</div>
