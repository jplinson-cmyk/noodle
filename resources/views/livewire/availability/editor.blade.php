{{-- "Restrict access" for a form that uses App\Availability\EditsAvailability. The form puts it in its own panel. --}}
@include('livewire.availability.set', ['set' => $availability, 'path' => '', 'depth' => 0])
