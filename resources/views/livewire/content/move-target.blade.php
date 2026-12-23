{{-- One section or subsection in the "Move" dialog, with a place after each of its activities. --}}
<button type="button" class="min-h-9 rounded-sm text-start font-bold text-accent-content hover:underline" wire:click="moveActivitiesTo({{ $container->id }})">{{ __('To the top of :title', ['title' => $name]) }}</button>
@if ($container->activities->isNotEmpty())
    <ul class="ms-6 space-y-1">
        @foreach ($container->activities as $row)
            @continue(in_array($row->id, $moving['ids'], true))
            <li>
                <button type="button" class="min-h-9 rounded-sm text-start text-accent-content hover:underline" wire:click="moveActivitiesTo({{ $container->id }}, {{ $row->id }})">{{ __('After :title', ['title' => $row->title]) }}</button>
                @if ($row->subsection && $intoSubsections)
                    <div class="ms-6">
                        @include('livewire.content.move-target', ['container' => $row->subsection, 'name' => $row->title])
                    </div>
                @endif
            </li>
        @endforeach
    </ul>
@endif
