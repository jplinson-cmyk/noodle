{{-- A rubric or marking guide to read. Needs $form, $results (by criterion id, may be empty) and $forStaff. --}}
@php
    $showPoints = $forStaff || $form->allows('show_points');
    $showComments = $forStaff || $form->method === 'guide' || $form->allows('show_comments');
@endphp

<div class="space-y-4">
    @if (filled($form->description))
        <x-markdown :text="$form->description" />
    @endif

    @foreach ($form->criteria as $criterion)
        @php($result = $results->get($criterion->id))

        <section class="space-y-2" wire:key="read-criterion-{{ $criterion->id }}">
            <h3 class="font-bold wrap-anywhere">{{ $criterion->title }}</h3>

            @if ($form->method === 'rubric')
                <ul class="flex flex-wrap gap-2">
                    @foreach ($criterion->levels as $level)
                        @php($picked = $result?->grading_level_id === $level->id)
                        <li @class(['min-w-32 flex-1 rounded-md border p-3 text-sm wrap-anywhere', 'border-success-line bg-success-soft text-success' => $picked, 'border-line' => ! $picked])>
                            {{ $level->body }}
                            @if ($showPoints)
                                <span class="mt-1 block font-bold">{{ trans_choice('{1}:points point|[0,*]:points points', (float) $level->points, ['points' => (float) $level->points]) }}</span>
                            @endif
                            @if ($picked)
                                <span class="mt-1 flex items-center gap-1 font-bold"><flux:icon.check variant="micro" aria-hidden="true" />{{ __('Chosen') }}</span>
                            @endif
                        </li>
                    @endforeach
                </ul>
            @else
                @if (filled($criterion->student_text))
                    <x-markdown :text="$criterion->student_text" />
                @endif
                @if ($forStaff && filled($criterion->marker_text))
                    <x-markdown :text="$criterion->marker_text" class="text-muted" />
                @endif
                @if ($showPoints)
                    <p class="font-bold">{{ $result ? (float) $result->points.' / '.(float) $criterion->max_points : __('Up to :max points', ['max' => (float) $criterion->max_points]) }}</p>
                @endif
            @endif

            @if ($showComments && filled($result?->comment))
                <p class="whitespace-pre-line wrap-anywhere">{{ $result->comment }}</p>
            @endif
        </section>
    @endforeach
</div>
