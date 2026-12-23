{{-- A text and media area on the course page. --}}
<div class="space-y-4">
    @if ($activity->intro)
        @include('livewire.glossary.text', ['text' => $activity->intro, 'course' => $activity->course])
    @endif
    @foreach ($activity->files->where('collection', 'media') as $file)
        @include('livewire.resources.player', ['file' => $file, 'label' => $activity->title])
    @endforeach
</div>
