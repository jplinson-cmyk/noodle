{{-- What staff see on the assignment page. $summary comes from AssignmentHome. --}}
@php
    $remaining = (new \App\Assignments\Dates($activity->opens_at, $activity->due_at, $activity->closes_at, null))->remaining(null);
    $lines = array_filter([
        __('Hidden from students') => $activity->is_visible ? __('No') : __('Yes'),
        __('Students') => $summary['participants'],
        ($assignment->team_submission ? __('Groups that submitted') : __('Submitted')) => $summary['submitted'],
        __('Needs grading') => $summary['toMark'],
        __('Due date') => \App\Support\LocalTime::display($activity->due_at),
        __('Time remaining') => $remaining[0] ?? null,
        __('Remind me to grade by') => \App\Support\LocalTime::display($assignment->remind_at),
    ], fn ($value) => $value !== null);
@endphp

<div class="flex flex-wrap gap-2">
    <flux:button :href="route('assignments.submissions', $activity)" wire:navigate>{{ __('See submissions') }}</flux:button>
    @if ($summary['first'] !== null)
        <flux:button variant="primary" :href="route('assignments.grader', [$activity, $summary['first']])">{{ __('Grade') }}</flux:button>
    @endif
</div>

<section aria-labelledby="grading-summary" class="space-y-3">
    <h2 id="grading-summary" class="text-2xl/7 font-bold">{{ __('Grading summary') }}</h2>
    <dl class="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
        @foreach ($lines as $label => $value)
            <div class="grid gap-1 px-4 py-3 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-4">
                <dt class="font-bold">{{ $label }}</dt>
                <dd>{{ $value }}</dd>
            </div>
        @endforeach
    </dl>
</section>
