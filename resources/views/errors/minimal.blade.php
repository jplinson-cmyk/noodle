{{-- Laravel's own 401 to 503 pages all extend this file, so it is the only error page. --}}
@php
    $minutes = max(1, (int) ceil(($exception->getHeaders()['Retry-After'] ?? 60) / 60));
    // A policy may say why, such as what to finish first.
    $why = $exception->getPrevious() instanceof Illuminate\Auth\Access\AuthorizationException ? $exception->getPrevious()->response()?->message() : null;
    [$heading, $text] = match ($exception->getStatusCode()) {
        401, 403 => [__('You cannot open this page'), $why ?? __('Your account does not have access to it. If you think it should, ask your teacher or administrator.')],
        404 => [__('Page not found'), __('It may have been moved or deleted, or it is not open to you yet.')],
        419 => [__('This page was open too long'), __('Go back, reload the page and try again.')],
        429 => [__('Too many tries'), trans_choice('Wait a minute, then try again.|Try again in :count minutes.', $minutes)],
        503 => [__('Back soon'), __('The site is being updated. Try again in a few minutes.')],
        default => [__('Something went wrong'), __('It is not your fault. Try again in a few minutes. If it keeps happening, tell your administrator.')],
    };
    // Signed-in people keep the site around them, and the way back from a role they are trying out. Not when the site itself is in trouble.
    $framed = auth()->check() && request()->isMethod('GET') && $exception->getStatusCode() < 500;
    $activity = request()->route('activity');
    $course = request()->route('course') ?? data_get($activity, 'course');
    // "Restrict access" on an activity the person may know about.
    $missing = $framed && $exception->getStatusCode() === 403 && $activity instanceof App\Models\Activity
        && $activity->availability(auth()->user()) === App\Enums\Availability::Restricted ? $activity->access(auth()->user())->reasons : [];
    $heading = $missing ? __('Not available yet') : $heading;
@endphp
@if ($framed)
    <x-layouts::app :title="$heading">
        @includeWhen($course instanceof App\Models\Course, 'livewire.people.role-strip')
        <div class="space-y-4">
            <x-page-header :title="$heading" />
            @if ($missing)
                <p>{{ __('You cannot open ":title" yet.', ['title' => $activity->title]) }}</p>
                @include('livewire.content.locked', ['reasons' => $missing, 'locked' => true])
                <flux:button variant="primary" :href="route('courses.show', $course)">{{ __('Back to the course') }}</flux:button>
            @else
                <p>{{ $text }}</p>
                <flux:button variant="primary" :href="route('dashboard')">{{ __('Go to your dashboard') }}</flux:button>
            @endif
        </div>
    </x-layouts::app>
@else
    <x-layouts::auth :title="$heading">
        <div class="flex flex-col gap-6">
            <x-auth-header :title="$heading" :description="$text" />
            <flux:button variant="primary" :href="route('dashboard')" class="w-full">{{ __('Go to your dashboard') }}</flux:button>
        </div>
    </x-layouts::auth>
@endif
