{{-- The three dates every activity can have. A type that returns true from placesDates() includes this in its own settings. --}}
@foreach ($activityType->dateLabels() as $field => $label)
    <x-datetime-input wire:model="{{ $field }}" :label="$label" />
@endforeach
