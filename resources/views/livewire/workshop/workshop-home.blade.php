@use('App\Enums\WorkshopPhase')
@use('App\Workshop\Grading')
@php
    $phase = $workshop->phase;
    $isMine = fn ($one) => $one->weight === 0 && $one->user_id === auth()->id();
@endphp

<div class="space-y-6">
    <section aria-labelledby="current-phase" class="space-y-3">
        <h2 id="current-phase" class="text-xl font-bold text-ink" aria-live="polite">{{ $phase->label() }}</h2>
        @error('phase')
            <x-alert tone="danger">{{ $message }}</x-alert>
        @enderror
        @include('livewire.workshop.planner')
    </section>

    @if ($phase === WorkshopPhase::Setup && ! $staff)
        <x-alert>{{ __('The workshop is being set up. Please wait until it moves to the next phase.') }}</x-alert>
    @endif

    @if ($phase === WorkshopPhase::Closed && filled($workshop->conclusion))
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Conclusion') }}</h2>
            <x-markdown :text="$workshop->conclusion" />
        </x-card>
    @endif

    @if (! $staff && $phase === WorkshopPhase::Closed)
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Your grades') }}</h2>
            @forelse ($marks as $mark)
                <p><span class="font-semibold">{{ $mark['label'] }}:</span> {{ __(':points of :max', ['points' => $mark['points'], 'max' => $mark['max']]) }}</p>
                @if (filled($mark['feedback']))
                    <x-markdown :text="$mark['feedback']" />
                @endif
            @empty
                <p class="text-muted">{{ __('You have no grades for this workshop.') }}</p>
            @endforelse
        </x-card>
    @endif

    @if (filled($workshop->submission_instructions) && ($phase === WorkshopPhase::Submission || ($staff ? $phase === WorkshopPhase::Setup : $canSubmit)))
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Instructions for submission') }}</h2>
            <x-markdown :text="$workshop->submission_instructions" />
        </x-card>
    @endif

    @if (filled($workshop->assessment_instructions) && ($phase === WorkshopPhase::Assessment || ($staff && $phase === WorkshopPhase::Setup)))
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Instructions for assessment') }}</h2>
            <x-markdown :text="$workshop->assessment_instructions" />
        </x-card>
    @endif

    @if ($workshop->examples_mode !== 'off' && ($canEdit || $examples->isNotEmpty()))
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Example submissions') }}</h2>
            @if ($examples->isNotEmpty())
                <ul class="divide-y divide-line rounded-md border border-line">
                    @foreach ($examples as $example)
                        @php($reference = $example->assessments->firstWhere('weight', '>', 0))
                        @php($mine = $example->assessments->first($isMine))
                        <li wire:key="example-{{ $example->id }}" class="flex flex-wrap items-center gap-3 px-4 py-3">
                            @if ($staff)
                                <a href="{{ route('workshops.submission', [$activity, $example->id]) }}" wire:navigate class="min-w-0 flex-1 basis-48 font-medium wrap-anywhere text-accent-content hover:underline">{{ $example->title }}</a>
                                <x-badge :tone="$reference ? 'success' : 'warning'">{{ $reference ? __('Reference ready') : __('Needs a reference assessment') }}</x-badge>
                                @if ($canEdit && $phase !== WorkshopPhase::Closed)
                                    <flux:button size="sm" :href="route('workshops.assess', [$activity, $example->id])" wire:navigate :aria-label="__('Reference assessment for :title', ['title' => $example->title])">{{ __('Assess') }}</flux:button>
                                @endif
                                @if ($canEdit)
                                    <flux:button size="sm" variant="ghost" icon="pencil" :href="route('workshops.example', [$activity, $example->id])" wire:navigate :aria-label="__('Edit :title', ['title' => $example->title])" />
                                @endif
                            @else
                                <span class="min-w-0 flex-1 basis-48 font-medium wrap-anywhere text-ink">{{ $example->title }}</span>
                                <x-badge :tone="$mine ? 'success' : 'neutral'">{{ $mine ? __('Assessed') : __('Not assessed yet') }}</x-badge>
                                @if ($mine || ($reference && in_array($phase, [WorkshopPhase::Submission, WorkshopPhase::Assessment], true)))
                                    <flux:button size="sm" :href="route('workshops.assess', [$activity, $example->id])" wire:navigate :aria-label="($mine ? __('Compare') : __('Assess')).': '.$example->title">{{ $mine ? __('Compare') : __('Assess') }}</flux:button>
                                @endif
                            @endif
                        </li>
                    @endforeach
                </ul>
            @endif
            @if ($canEdit)
                <flux:button icon="plus" :href="route('workshops.example', [$activity, 'new'])" wire:navigate>{{ __('Add example submission') }}</flux:button>
            @endif
        </x-card>
    @endif

    @if ($staff)
        @if ($runsAll && $phase === WorkshopPhase::Evaluation)
            <x-card>
                <form wire:submit="calculate" class="flex flex-wrap items-end gap-4">
                    <div class="min-w-0 flex-1 basis-64">
                        <h2 class="text-lg font-bold text-ink">{{ __('Grading evaluation') }}</h2>
                        <p class="text-sm text-muted">{{ __('Each submission gets the average of its assessments. Each assessment is compared with the best one, the one nearest to that average. An assessment that was not done counts as 0.') }}</p>
                    </div>
                    <flux:select wire:model="strictness" :label="__('Comparison of assessments')" class="w-44">
                        @foreach (Grading::STRICTNESS as $value => $name)
                            <flux:select.option :value="$value">{{ __($name) }}</flux:select.option>
                        @endforeach
                    </flux:select>
                    <flux:button type="submit" variant="primary">{{ __('Re-calculate grades') }}</flux:button>
                </form>
            </x-card>
        @endif

        @if ($phase !== WorkshopPhase::Setup)
            <section aria-labelledby="report" class="space-y-3">
                <h2 id="report" class="text-lg font-bold text-ink">{{ $phase === WorkshopPhase::Submission ? __('Submissions report') : __('Grades report') }}</h2>
                @include('livewire.groups.picker', ['activity' => $activity])
                @include('livewire.workshop.report')
            </section>
        @endif
    @elseif ($phase !== WorkshopPhase::Setup)
        @if ($toAssess->isNotEmpty())
            <x-card class="space-y-3">
                <h2 class="text-lg font-bold text-ink">{{ $phase === WorkshopPhase::Assessment ? __('Assigned submissions to assess') : __('Your assessments') }}</h2>
                <ul class="divide-y divide-line rounded-md border border-line">
                    @foreach ($toAssess as $one)
                        <li wire:key="assess-{{ $one->id }}" class="flex flex-wrap items-center gap-3 px-4 py-3">
                            <div class="min-w-0 flex-1 basis-48">
                                <p class="font-medium wrap-anywhere text-ink">{{ $one->submission->title }}</p>
                                <p class="text-sm text-muted">{{ $one->submission->user_id === auth()->id() ? __('Your own work') : __('by :name', ['name' => $one->submission->user->name]) }}</p>
                            </div>
                            <x-badge :tone="$one->assessed_at ? 'success' : 'neutral'">{{ $one->assessed_at ? __('Assessed') : __('Not assessed yet') }}</x-badge>
                            @if ($phase === WorkshopPhase::Assessment || $one->assessed_at)
                                <flux:button size="sm" :variant="$one->assessed_at ? 'outline' : 'primary'" :href="route('workshops.assess', [$activity, $one->workshop_submission_id])" wire:navigate :aria-label="($one->assessed_at ? __('Open') : __('Assess')).': '.$one->submission->title">{{ $one->assessed_at ? __('Open') : __('Assess') }}</flux:button>
                            @endif
                        </li>
                    @endforeach
                </ul>
            </x-card>
        @elseif ($phase === WorkshopPhase::Assessment)
            <x-alert>{{ __('No submission has been allocated to you yet.') }}</x-alert>
        @endif

        <x-card class="space-y-4">
            <h2 class="text-lg font-bold text-ink">{{ __('Your submission') }}</h2>
            @if ($submission)
                @include('livewire.workshop.work')
                <div class="flex flex-wrap gap-2">
                    @if ($canChange)
                        <flux:button variant="primary" :href="route('workshops.submit', $activity)" wire:navigate>{{ __('Edit submission') }}</flux:button>
                    @endif
                    @if ($phase === WorkshopPhase::Closed)
                        <flux:button :href="route('workshops.submission', [$activity, $submission->id])" wire:navigate>{{ __('See the assessments of your work') }}</flux:button>
                    @endif
                </div>
            @else
                <p class="text-muted">{{ __('You have not handed in your work.') }}</p>
                @if ($canSubmit)
                    <flux:button variant="primary" :href="route('workshops.submit', $activity)" wire:navigate>{{ __('Add submission') }}</flux:button>
                @endif
            @endif
        </x-card>
    @endif

    @if ($published->isNotEmpty())
        <x-card class="space-y-3">
            <h2 class="text-lg font-bold text-ink">{{ __('Published submissions') }}</h2>
            <ul class="divide-y divide-line rounded-md border border-line">
                @foreach ($published as $one)
                    <li wire:key="published-{{ $one->id }}" class="px-4 py-3">
                        <a href="{{ route('workshops.submission', [$activity, $one->id]) }}" wire:navigate class="font-medium wrap-anywhere text-accent-content hover:underline">{{ $one->title }}</a>
                        <span class="block text-sm text-muted">{{ __('by :name', ['name' => $one->user->name]) }}</span>
                    </li>
                @endforeach
            </ul>
        </x-card>
    @endif
</div>
