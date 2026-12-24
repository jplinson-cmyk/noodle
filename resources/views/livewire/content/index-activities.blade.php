<ul class="ms-4 min-h-1" @if ($editing) wire:sort="sortActivity" wire:sort:group-id="{{ $container->id }}" wire:sort:config="{ handle: '[data-index-activity-handle]' }" wire:sort:group="index-activities" @endif>
    @foreach ($container->activities as $row)
        @php
            $type = $types[$row->type] ?? App\Activities\ActivityTypes::for($row);
            $locked = ! $staff && ($row->waits() || ! $row->access($user)->open);
            $tracked = $learner && $course->tracksCompletion() && $row->completion_rule !== App\Enums\CompletionRule::None;
            $isDone = in_array($row->id, $completed, true);
            $here = $activity?->is($row) ?? false;
            $failed = $tracked && ! $isDone && $row->completion_rule === App\Enums\CompletionRule::Passed
                && App\Availability\Facts::of($user, $course->id)->passed($row->id) === false;
        @endphp
        <li wire:key="index-activity-{{ $row->id }}" @if ($editing) wire:sort:item="{{ $row->id }}" @endif>
            <div @class(['index-row flex items-center gap-1 rounded-sm border-s-4 pe-1 data-seen:border-accent data-seen:font-bold', 'border-accent bg-accent-soft font-bold' => $here, 'border-transparent hover:bg-sunk-strong' => ! $here])
                x-bind:data-seen="seen === 'activity-{{ $row->id }}'">
                @if ($row->subsection)
                    @include('livewire.content.index-chevron', ['id' => $row->subsection->id, 'name' => $row->title])
                @else
                <span class="flex size-5 shrink-0 items-center justify-center">
                    @if ($tracked)
                        @if ($isDone)
                            <flux:icon.check-circle variant="micro" class="text-success-strong" aria-hidden="true" /><span class="sr-only">{{ __('Done:') }}</span>
                        @elseif ($failed)
                            <flux:icon.x-circle variant="micro" class="text-danger-strong" aria-hidden="true" /><span class="sr-only">{{ __('Failed:') }}</span>
                        @else
                            <span class="size-3 rounded-full border-2 border-line-strong" aria-hidden="true"></span><span class="sr-only">{{ __('To do:') }}</span>
                        @endif
                    @endif
                </span>
                @endif
                @if ($locked)
                    <span class="min-w-0 flex-1 py-1.5 text-muted wrap-anywhere">{{ $row->title }}</span>
                @elseif ($type->showsInline())
                    <a href="{{ route('courses.show', $course) }}#activity-{{ $row->id }}" class="min-w-0 flex-1 rounded-sm py-1.5 wrap-anywhere">{{ $row->title }}</a>
                @elseif (! $editing && in_array($row->type, ['file', 'link'], true))
                    {{-- resources.open knows where this one leads; wire:navigate cannot follow it to a file or another website. --}}
                    <a href="{{ route('resources.open', $row) }}" @if ($here) aria-current="page" @endif @class(['min-w-0 flex-1 rounded-sm py-1.5 wrap-anywhere', 'text-muted' => ! $row->is_visible])>{{ $row->title }}</a>
                @else
                    <a href="{{ route('activities.show', $row) }}" wire:navigate @if ($here) aria-current="page" @endif @class(['min-w-0 flex-1 rounded-sm py-1.5 wrap-anywhere', 'text-muted' => ! $row->is_visible])>{{ $row->title }}</a>
                @endif
                @if (! $row->is_visible)
                    <flux:icon.eye-slash variant="micro" class="shrink-0 text-muted" aria-hidden="true" /><span class="sr-only">{{ __('Hidden from students') }}</span>
                @elseif ($locked)
                    <flux:icon.lock-closed variant="micro" class="shrink-0 text-muted" aria-hidden="true" /><span class="sr-only">{{ __('Not available yet') }}</span>
                @endif
                @if ($editing)
                    <span class="index-tools">
                    <span data-index-activity-handle class="flex size-7 shrink-0 cursor-grab items-center justify-center text-muted max-sm:hidden" title="{{ __('Drag to move') }}"><flux:icon.arrows-up-down variant="micro" aria-hidden="true" /></span>
                    @include('livewire.content.index-menu', ['row' => 'activity-'.$row->id, 'label' => __('Options for :title', ['title' => $row->title]), 'view' => 'livewire.content.activity-menu', 'with' => ['activity' => $row]])
                    </span>
                @endif
            </div>
            @if ($row->subsection)
                <div id="index-{{ $row->subsection->id }}" x-show="! collapsed.includes({{ $row->subsection->id }})" @if (in_array($row->subsection->id, $collapsed, true)) style="display: none" @endif>
                    @include('livewire.content.index-activities', ['container' => $row->subsection])
                </div>
            @endif
        </li>
    @endforeach
</ul>
