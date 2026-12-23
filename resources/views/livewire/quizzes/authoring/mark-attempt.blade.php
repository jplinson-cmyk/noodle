@php $show = array_fill_keys(App\Quizzes\ReviewOptions::WHAT, true); @endphp
<div class="space-y-6">
    <x-page-header
        :title="$attempt->user->name"
        :breadcrumbs="[
            ['label' => $attempt->activity->course->code, 'url' => route('courses.show', $attempt->activity->course)],
            ['label' => $attempt->activity->title, 'url' => route('activities.show', $attempt->activity)],
            ['label' => __('Attempts'), 'url' => route('quizzes.attempts', $attempt->activity)],
            ['label' => __('Attempt :n', ['n' => $attempt->number]), 'url' => null],
        ]"
    >
        {{ __('Attempt :n', ['n' => $attempt->number]) }}@if ($attempt->submitted_at), {{ __('finished') }} <x-datetime :value="$attempt->submitted_at" />@endif
    </x-page-header>

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="rounded-lg border border-line bg-surface px-4 py-3 text-sm">{{ $status }}</p>
        @endif
    </div>

    @unless ($finished)
        <p class="text-sm text-muted">{{ __('The student is still working on this attempt. You can mark it once it is finished.') }}</p>
    @endunless

    <form wire:submit="save" class="space-y-4">
        <ol class="space-y-4">
            @foreach ($answers as $answer)
                @php
                    $question = $answer->question;
                    $essay = $question['type'] === 'essay';
                @endphp
                <li wire:key="answer-{{ $answer->id }}">
                    <x-card class="space-y-4">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <h2 class="font-semibold">{{ __('Question :n', ['n' => $loop->iteration]) }}</h2>
                            @if ($finished && $question['type'] !== 'description')
                                @if ($answer->points === null)
                                    <x-badge tone="warning">{{ __('Needs a mark') }}</x-badge>
                                @else
                                    <x-badge>{{ $answer->marked_by ? __('Marked by :name', ['name' => $answer->marker->name]) : __('Marked automatically') }}</x-badge>
                                @endif
                            @endif
                        </div>

                        @include('livewire.quizzes.question.review', ['response' => $answer->response, 'key' => $answer->answer_key, 'show' => $show, 'mine' => false])

                        @if (filled($answer->answer_key['grader_info'] ?? null))
                            <div class="rounded-md border border-info-line bg-info-soft px-4 py-3">
                                <h3 class="font-semibold">{{ __('Information for markers') }}</h3>
                                <x-markdown :text="$answer->answer_key['grader_info']" />
                            </div>
                        @endif

                        @if ($finished && $question['type'] !== 'description')
                            <div class="grid items-start gap-4 border-t border-line pt-4 sm:grid-cols-[10rem_1fr]">
                                <flux:input
                                    wire:model="marks.{{ $answer->id }}.points"
                                    inputmode="decimal"
                                    :label="__('Points out of :max', ['max' => (float) $answer->max_points])"
                                    :description:trailing="$essay ? null : __('Clear it to go back to the automatic mark.')"
                                />
                                <flux:textarea wire:model="marks.{{ $answer->id }}.feedback" rows="2" :label="__('Feedback')" />
                            </div>
                        @endif
                    </x-card>
                </li>
            @endforeach
        </ol>

        @if ($finished)
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Save marks') }}</flux:button>
                @if ($hasNext)
                    <flux:button wire:click="saveAndNext">{{ __('Save and mark the next one') }}</flux:button>
                @endif
            </div>
        @endif
    </form>
</div>
