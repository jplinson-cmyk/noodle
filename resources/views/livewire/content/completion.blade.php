{{--
    The completion control of one activity, on the course page and in the footer of the activity.
    Needs $activity, $type, $course, $learner, $staff, $canTick, $complete and $tickMethod.
--}}
@php
    $rule = $activity->completion_rule;
    // Read once for the whole course, and only from marks the student can see.
    $failed = $learner && ! $complete && $rule === App\Enums\CompletionRule::Passed
        && App\Availability\Facts::of(auth()->user(), $course->id)->passed($activity->id) === false;
@endphp

@if ($course->tracksCompletion() && $rule !== App\Enums\CompletionRule::None)
    @if ($learner && $rule === App\Enums\CompletionRule::Manual)
        @if ($canTick)
            <button type="button" wire:click="{{ $tickMethod }}" wire:loading.attr="disabled" @class([
                'inline-flex min-h-9 items-center gap-1 rounded-sm border px-3 text-sm max-sm:min-h-11',
                'border-success-line bg-success-soft text-success' => $complete,
                'border-line-strong bg-surface hover:bg-sunk-strong' => ! $complete,
            ])>
                @if ($complete)
                    <flux:icon.check variant="micro" aria-hidden="true" />{{ __('Done') }}<span class="sr-only">. {{ __('Mark :title as not done', ['title' => $activity->title]) }}</span>
                @else
                    {{ __('Mark as done') }}<span class="sr-only">: {{ $activity->title }}</span>
                @endif
            </button>
        @endif
    @elseif ($learner || $staff)
        <flux:tooltip toggleable position="bottom">
            <button type="button" @class([
                'inline-flex min-h-9 items-center gap-1 rounded-sm border px-3 text-sm max-sm:min-h-11',
                'border-success-line bg-success-soft text-success' => $learner && $complete,
                'border-danger-line bg-danger-soft text-danger-strong' => $failed,
                'border-line bg-surface hover:bg-sunk-strong' => ! $failed && ! ($learner && $complete),
            ])>
                @if (! $learner)
                    {{ __('Completion') }}
                @elseif ($complete)
                    <flux:icon.check variant="micro" aria-hidden="true" />{{ __('Done') }}
                @elseif ($failed)
                    <flux:icon.x-mark variant="micro" aria-hidden="true" />{{ __('Failed') }}
                @else
                    {{ __('To do') }}
                @endif
                <span class="sr-only">: {{ $activity->title }}</span>
                <flux:icon.chevron-down variant="micro" aria-hidden="true" />
            </button>
            <flux:tooltip.content class="max-w-72 border border-line bg-surface! px-3! py-2! text-sm! font-normal! text-ink!">
                @if (! $learner || $course->show_completion_conditions)
                    <p class="font-bold">{{ $learner ? __('To finish this activity:') : __('To finish this activity, students must:') }}</p>
                    <p class="flex items-start gap-1">
                        @if ($learner && $complete)
                            <flux:icon.check variant="micro" class="mt-0.5 shrink-0 text-success-strong" aria-hidden="true" /><span class="sr-only">{{ __('Done:') }}</span>
                        @elseif ($learner)
                            <flux:icon.x-mark variant="micro" class="mt-0.5 shrink-0 text-muted" aria-hidden="true" /><span class="sr-only">{{ __('Not done:') }}</span>
                        @endif
                        <span>{{ $type->completionLabel($rule->value) }}</span>
                    </p>
                @else
                    <p>{{ $complete ? __('You have finished this activity.') : __('You have not finished this activity yet.') }}</p>
                @endif
                @if ($activity->expected_completion_at)
                    <p class="mt-1">{{ __('Expected by') }} <x-datetime :value="$activity->expected_completion_at" /></p>
                @endif
            </flux:tooltip.content>
        </flux:tooltip>
    @endif
@endif
