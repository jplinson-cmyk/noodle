{{-- The file facts the teacher chose to show, such as "PDF, 1.2 MB". Under the name on the course page, and on the activity page. --}}
@php
    $facts = $activity->fileResource;
    $shown = $facts && ($facts->show_size || $facts->show_type || $facts->show_date) ? $activity->files->firstWhere('collection', 'content') : null;
@endphp

@if ($shown)
    <p class="flex flex-wrap gap-x-3 text-sm text-muted">
        @if ($facts->show_type)
            <span>{{ $shown->typeLabel() }}</span>
        @endif
        @if ($facts->show_size)
            <span>{{ $shown->sizeLabel() }}</span>
        @endif
        @if ($facts->show_date)
            <span>{{ __('Uploaded') }} <x-datetime :value="$shown->created_at" /></span>
        @endif
    </p>
@endif
