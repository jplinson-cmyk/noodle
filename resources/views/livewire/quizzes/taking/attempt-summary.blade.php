@use('App\Quizzes\Taking\Progress')
@php
    $questions = $this->answers->reject(Progress::isInformation(...));
    $open = $questions->whereNull('response');
    $url = fn ($answer) => $late || $sequential
        ? null
        : route('quizzes.attempt', ['attempt' => $attempt, 'page' => array_search($answer->page, $this->pages) + 1])."#question-{$answer->id}";
@endphp

<div>
    <x-page-header
        :title="$attempt->activity->title"
        :breadcrumbs="[
            ['label' => $attempt->activity->course->code, 'url' => route('courses.show', $attempt->activity->course)],
            ['label' => $attempt->activity->title, 'url' => route('activities.show', $attempt->activity)],
            ['label' => __('Summary of attempt'), 'url' => null],
        ]"
    />

    <div class="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
        @component('livewire.quizzes.taking.partials.panel', [
            'answers' => $this->answers, 'attempt' => $attempt, 'numbers' => $numbers, 'show' => $show, 'current' => null, 'link' => $url,
        ])
            @slot('before')
                @include('livewire.quizzes.taking.partials.clock')
            @endslot
        @endcomponent

        <div class="min-w-0 space-y-5">
            <h2 class="text-2xl/8 font-bold">{{ __('Summary of attempt') }}</h2>

            @if ($late)
                <x-alert tone="warning">
                    {{ __('Your time is up, so answers can no longer change. Submit the attempt before :time or it does not count.', ['time' => \App\Support\LocalTime::display($deadline)]) }}
                </x-alert>
            @elseif ($open->isNotEmpty())
                <x-alert tone="warning">
                    {{ trans_choice(':count question has no answer yet.|:count questions have no answer yet.', $open->count()) }}
                </x-alert>
            @endif

            <x-table :aria-label="__('Summary of attempt')">
                <x-slot:head>
                    <th scope="col">{{ __('Question') }}</th>
                    <th scope="col">{{ __('Status') }}</th>
                </x-slot:head>
                @foreach ($this->answers as $answer)
                    @if (filled($answer->heading))
                        <tr wire:key="heading-{{ $answer->id }}"><th scope="colgroup" colspan="2" class="font-bold!">{{ $answer->heading }}</th></tr>
                    @endif
                    @continue(Progress::isInformation($answer))
                    <tr wire:key="row-{{ $answer->id }}">
                        <th scope="row">
                            @if ($url($answer))
                                <a href="{{ $url($answer) }}" class="text-accent-content hover:underline"><span class="sr-only">{{ __('Question') }} </span>{{ $numbers[$answer->id] }}</a>
                            @else
                                {{ $numbers[$answer->id] }}
                            @endif
                            @if ($answer->flagged)
                                <span class="ms-2 inline-flex items-center gap-1 text-sm"><flux:icon.flag variant="micro" class="size-4 text-danger-strong" aria-hidden="true" />{{ __('Flagged') }}</span>
                            @endif
                        </th>
                        <td>{{ Progress::describe(Progress::state($answer, $show), $attempt->status)[0] }}</td>
                    </tr>
                @endforeach
            </x-table>

            <div class="flex flex-wrap justify-center gap-2">
                @unless ($late)
                    <flux:button :href="route('quizzes.attempt', $attempt)">{{ __('Return to attempt') }}</flux:button>
                @endunless
                <flux:modal.trigger name="submit-attempt">
                    <flux:button variant="primary">{{ __('Submit all and finish') }}</flux:button>
                </flux:modal.trigger>
            </div>
        </div>
    </div>

    <flux:modal name="submit-attempt" class="max-w-lg">
        {{-- Flux puts attributes on the wrapper, so name the dialog itself here. --}}
        <h2 id="submit-heading" x-init="$el.closest('dialog').setAttribute('aria-labelledby', 'submit-heading')" class="text-xl font-bold">{{ __('Submit all your answers and finish?') }}</h2>

        <p class="mt-3">{{ __('Once you submit, you cannot change your answers in this attempt.') }}</p>
        @if ($open->isNotEmpty())
            <p class="mt-2 font-medium">{{ __('Questions without an answer: :count', ['count' => $open->count()]) }}</p>
        @endif

        <div class="mt-6 flex flex-wrap justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button variant="primary" wire:click="submit">{{ __('Submit all and finish') }}</flux:button>
        </div>
    </flux:modal>
</div>
