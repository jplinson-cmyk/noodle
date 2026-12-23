<section class="space-y-4" aria-label="{{ __('Survey') }}">
    @if ($staff)
        <dl class="flex flex-wrap gap-x-10 gap-y-2">
            <div><dt class="text-sm text-muted">{{ __('Submitted answers') }}</dt><dd class="text-xl/6 font-bold">{{ $responses }}</dd></div>
            <div><dt class="text-sm text-muted">{{ __('Questions') }}</dt><dd class="text-xl/6 font-bold">{{ $questions }}</dd></div>
        </dl>
        @if ($closed)
            <p class="text-sm text-muted">{{ __('With separate groups, only teachers can read anonymous answers.') }}</p>
        @endif
        <div class="flex flex-wrap gap-2">
            @can('update', $activity)
                <flux:button variant="primary" :href="route('feedback.questions', $activity)" wire:navigate>{{ __('Edit questions') }}</flux:button>
            @endcan
            @if ($questions)
                <flux:button :href="route('feedback.answer', $activity)" wire:navigate>{{ __('Preview questions') }}</flux:button>
            @endif
        </div>
    @endif

    <p>{{ $feedback->is_anonymous ? __('Answers are anonymous. Nobody sees who wrote them.') : __('Your name is recorded and shown with your answers.') }}</p>

    @if ($answered)
        <x-alert tone="success">{{ __('You have answered these questions.') }}</x-alert>
    @endif

    @if ($canAnswer || ($canAnalyse && ! $staff))
        <div class="flex flex-wrap gap-2">
            @if ($canAnswer)
                <flux:button variant="primary" :href="route('feedback.answer', $activity)" wire:navigate>{{ $answered ? __('Answer again') : __('Answer the questions') }}</flux:button>
            @endif
            @if ($canAnalyse && ! $staff)
                <flux:button :href="route('feedback.analysis', $activity)" wire:navigate>{{ __('See the results') }}</flux:button>
            @endif
        </div>
    @endif

    @if (! $questions)
        <x-empty-state icon="megaphone" :title="__('There are no questions yet')" />
    @endif
</section>
