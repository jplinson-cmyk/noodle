{{-- The keyboard way to move things: pick the new place from a list. --}}
<flux:modal name="move" class="w-full max-w-lg">
    @if ($moving)
        {{-- A subsection cannot go inside another one. --}}
        @php $intoSubsections = ! $all->flatMap->activities->whereIn('id', $moving['ids'])->contains('type', App\Content\SubsectionType::KEY); @endphp
        <div class="space-y-4">
            <flux:heading level="2" size="lg">{{ $moving['kind'] === 'section' ? __('Move section') : __('Move activity') }}</flux:heading>
            <p>{{ __('Choose the new place.') }}</p>

            <ul class="space-y-1">
                @foreach ($all as $target)
                    @if ($moving['kind'] === 'section')
                        @continue(in_array($target->id, $moving['ids'], true))
                        <li>
                            <button type="button" class="min-h-9 rounded-sm text-start text-accent-content hover:underline" wire:click="moveSectionsAfter({{ $target->id }})">{{ __('After :title', ['title' => $target->title]) }}</button>
                        </li>
                    @else
                        <li>
                            @include('livewire.content.move-target', ['container' => $target, 'name' => $target->title])
                        </li>
                    @endif
                @endforeach
            </ul>
        </div>
    @endif
</flux:modal>
