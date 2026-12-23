@use('App\Grades\Scales')

{{-- What one version was given, as its writer sees it. Needs $mark (a Grade), $work (the version, or null), $results, $form, $item, $assignment and $line. --}}
@php($files = $work?->markIsFree() ? $work->files->where('collection', 'feedback') : collect())

<dl class="divide-y divide-line overflow-hidden rounded-md border border-line bg-surface">
    @if ($item->takesPoints() && $mark->points !== null)
        <div class="{{ $line }}">
            <dt class="font-bold">{{ __('Grade') }}</dt>
            <dd>{{ Scales::format($item, (float) $mark->points) }}@if ($item->type === 'value') / {{ number_format((float) $item->max_points, 2, '.', '') }}@endif</dd>
        </div>
    @endif
    <div class="{{ $line }}">
        <dt class="font-bold">{{ __('Graded on') }}</dt>
        <dd><x-datetime :value="$mark->updated_at" /></dd>
    </div>
    @if (! $assignment->hide_grader && $mark->marker)
        <div class="{{ $line }}">
            <dt class="font-bold">{{ __('Graded by') }}</dt>
            <dd>{{ $mark->marker->name }}</dd>
        </div>
    @endif
    @if ($form && $results->isNotEmpty())
        <div class="{{ $line }}">
            <dt class="font-bold">{{ $form->name }}</dt>
            <dd class="min-w-0">@include('livewire.assignments.criteria', ['forStaff' => false])</dd>
        </div>
    @endif
    @if (filled($mark->feedback))
        <div class="{{ $line }}">
            <dt class="font-bold">{{ __('Feedback comments') }}</dt>
            <dd class="min-w-0"><x-markdown :text="$mark->feedback" class="wrap-anywhere" /></dd>
        </div>
    @endif
    @if ($files->isNotEmpty())
        <div class="{{ $line }}">
            <dt class="font-bold">{{ __('Feedback files') }}</dt>
            <dd class="min-w-0"><x-file-list :files="$files" /></dd>
        </div>
    @endif
</dl>
