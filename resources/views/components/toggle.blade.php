{{-- A switch with its label beside it. Bind it with wire:model.live. --}}
@props(['label', 'description' => null])

<flux:switch align="left" :label="$label" :description="$description" {{ $attributes }} />
