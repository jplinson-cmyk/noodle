<div>
    <x-page-header :title="__('Preview: :question', ['question' => $name])" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Question bank'), 'url' => route('courses.questions', $course)],
        ['label' => __('Preview'), 'url' => null],
    ]">{{ __('Version :number', ['number' => $number]) }}. {{ __('Nothing you enter is saved.') }}</x-page-header>

    {{-- The key makes a new try start with fresh fields. --}}
    <x-card wire:key="{{ $try }}-{{ $finished ? 'done' : ($hinting ? 'hint' : 'open') }}">
        @if ($finished)
            <div role="status" class="mb-4 font-medium">
                @if ($question['type'] === 'description')
                    {{ __('This text has no answer and no mark.') }}
                @elseif ($earned === null)
                    {{ __('A person marks this question.') }}
                @else
                    {{ __('Mark :earned out of :mark', ['earned' => $earned, 'mark' => (float) $mark]) }}
                @endif
            </div>
            @include('livewire.quizzes.question.review', ['mine' => true])
        @else
            @include('livewire.quizzes.question.input', ['model' => 'answer', 'uid' => $try, 'locked' => $hinting])

            @if ($last)
                <div role="status" class="mt-4 space-y-2 rounded-md border border-warning-line bg-warning-soft px-4 py-3">
                    <p class="font-semibold">{{ __('Last check:') }} {{ App\Quizzes\Taking\Progress::describe(App\Quizzes\AnswerMarker::state($question, $last['fraction'], $last['response']), App\Enums\AttemptStatus::Graded)[0] }}</p>
                    @if ($show_feedback)
                        @foreach (App\Quizzes\AnswerMarker::feedback($question, $key, $last['response']) as $line)
                            <x-markdown :text="$line" />
                        @endforeach
                    @endif
                    @if (filled($hint['text'] ?? null))
                        <x-markdown :text="$hint['text']" />
                    @endif
                    @if ($hint['count'] ?? false)
                        <p>{{ __('Right so far: :count', ['count' => App\Quizzes\AnswerMarker::countRight($question, $key, $last['response'])]) }}</p>
                    @endif
                    @if ($hinting)
                        <p>{{ __('Tries left: :count', ['count' => $left]) }}</p>
                        <flux:button wire:click="tryAgain">{{ __('Try again') }}</flux:button>
                    @endif
                </div>
            @endif
            @if ($canCheck && ! $hinting)
                <flux:button class="mt-4" wire:click="check">{{ __('Check') }}</flux:button>
            @endif
        @endif
    </x-card>

    <div class="mt-4 flex flex-wrap gap-2">
        <flux:button wire:click="restart">{{ __('Start again') }}</flux:button>
        @unless ($finished || $hinting || in_array($question['type'], ['description', 'essay'], true))
            <flux:button wire:click="fillIn">{{ __('Fill in right answers') }}</flux:button>
        @endunless
        @unless ($finished)
            <flux:button variant="primary" wire:click="finish">{{ __('Submit and finish') }}</flux:button>
        @endunless
        <flux:button x-on:click="window.close(); Livewire.navigate({{ Js::from(route('courses.questions', $course)) }})">{{ __('Close preview') }}</flux:button>
    </div>

    <x-form-section :title="__('Preview options')" class="mt-6">
        <div class="space-y-4">
            <flux:select wire:model.live="behaviour" class="max-w-sm" :label="__('How questions behave')" :description="__('Changing this starts again.')">
                @foreach ($behaviours as $one)
                    <option value="{{ $one->value }}">{{ $one->label() }}</option>
                @endforeach
            </flux:select>
            <flux:input wire:model.live.debounce.500ms="mark" inputmode="decimal" class="max-w-32" :label="__('Marked out of')" />
            <flux:checkbox wire:model.live="show_answer" :label="__('Show the right answer')" />
            <flux:checkbox wire:model.live="show_feedback" :label="__('Show feedback')" />
        </div>
    </x-form-section>
</div>
