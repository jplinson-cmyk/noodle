{{-- One piece of work to read. Expects $submission with files and user, and $activity. --}}
<article class="space-y-4" aria-labelledby="work-{{ $submission->id }}">
    <div>
        <h3 id="work-{{ $submission->id }}" class="text-lg font-bold wrap-anywhere text-ink">{{ $submission->title }}</h3>
        <p class="flex flex-wrap items-center gap-2 text-sm text-muted">
            @if ($submission->isExample())
                <x-badge>{{ __('Example') }}</x-badge>
            @else
                <span>{{ __('by :name', ['name' => $submission->user->name]) }}</span>
                <span>{{ __('handed in') }} <x-datetime :value="$submission->submitted_at" /></span>
                @if ($activity->due_at && $submission->submitted_at->gt($activity->due_at))
                    <x-badge tone="warning">{{ __('Late') }}</x-badge>
                @endif
            @endif
        </p>
    </div>
    @if (filled($submission->body))
        <x-markdown :text="$submission->body" class="wrap-anywhere" />
    @endif
    <x-file-list :files="$submission->files" />
</article>
