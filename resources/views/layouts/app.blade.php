{{--
    Pages pass ->layoutData([...]) with any of: title, course, activity, blocks (a Livewire component name), wide, canEdit.
    See docs/design-interface.md.
--}}
@php
    $course ??= null;
    $blocks ??= null;
    // Teachers keep the switch on every page of their course. A page whose own rule differs passes canEdit.
    $canEdit ??= $course && auth()->user()?->can('update', $course);
    $wide = ($wide ?? false) || request()->routeIs('courses.participants', 'assignments.submissions', 'quizzes.attempts', 'quizzes.questions', 'quizzes.reports*', 'quizzes.overrides', 'grades.course', 'admin.*');
    $index = $course && auth()->check() && class_exists(\App\Livewire\Content\CourseIndex::class);
@endphp
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head')
    </head>
    <body class="min-h-screen antialiased">
        <a href="#main" class="sr-only z-50 rounded-sm bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">{{ __('Skip to content') }}</a>

        <x-top-bar :$course :$canEdit />

        <div @class(['frame', 'frame-full' => $wide])>
            @if ($index)
                <x-drawer side="start" :label="__('course index')" open>
                    <x-slot:header>
                        <a href="{{ route('courses.show', $course) }}" wire:navigate class="line-clamp-2 font-bold text-accent-content hover:underline">{{ $course->title }}</a>
                    </x-slot:header>
                    <livewire:content.course-index :course="$course" :activity="$activity ?? null" />
                </x-drawer>
            @endif

            <main id="main" tabindex="-1" class="outline-none">
                @include('livewire.admin.server.notice')
                @includeWhen($course, 'livewire.people.role-strip')

                @if (session('status'))
                    <x-auth-session-status class="mb-4" :status="session('status')" />
                @endif

                {{ $slot }}
            </main>

            @if ($blocks)
                <x-drawer side="end" :label="__('block drawer')" :open="! $course">
                    @livewire($blocks, array_filter(['course' => $course, 'activity' => $activity ?? null]))
                </x-drawer>
            @endif

            <x-page-help />
        </div>

        @persist('toast')
            <flux:toast.group position="top center">
                <flux:toast />
            </flux:toast.group>
        @endpersist

        <x-confirm-dialog />

        @fluxScripts
    </body>
</html>
