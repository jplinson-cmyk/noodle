{{-- Above a course page while a teacher tries out a role, or for a guest. Needs $course. --}}
@auth
    @if ($trying = App\People\RoleSwitch::current(auth()->user(), $course))
        <x-alert tone="warning" class="mb-4">
            <form method="POST" action="{{ route('courses.switch-role.reset', $course) }}" class="flex flex-wrap items-center gap-3">
                @csrf
                <span>{{ __('Viewing as :role.', ['role' => __(Str::ucfirst($trying))]) }}</span>
                <button type="submit" class="font-semibold underline">{{ __('Return to my normal role') }}</button>
            </form>
        </x-alert>
    @elseif (App\People\Guests::reads(auth()->user(), $course))
        <x-alert class="mb-4">
            {{ __('You are reading this course as a guest.') }}
            @if (App\People\EnrolmentMethods::selfClosedBecause($course) === null)
                <a href="{{ route('courses.join', $course) }}" wire:navigate class="font-semibold underline">{{ __('Enrol me') }}</a>
            @endif
        </x-alert>
    @endif
@endauth
