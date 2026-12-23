<div class="space-y-4">
    @include('livewire.glossary.text', ['text' => $activity->page?->body, 'course' => $activity->course])

    @if ($activity->page?->show_modified)
        <p class="text-sm text-muted">{{ __('Last modified:') }} <x-datetime :value="$activity->page->updated_at" /></p>
    @endif
</div>
