{{-- The grader fills the window: no site bar, no drawers. --}}
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head')
    </head>
    <body class="min-h-screen antialiased">
        <a href="#main" class="sr-only z-50 rounded-sm bg-accent px-4 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:start-4 focus:top-4">{{ __('Skip to content') }}</a>

        {{ $slot }}

        {{-- Away from the save buttons: they are at the bottom right, and on a phone all along the bottom. --}}
        <style>@media (width < 64rem) { ui-toast-group { margin-bottom: 5.5rem } }</style>
        <flux:toast.group position="bottom start">
            <flux:toast />
        </flux:toast.group>

        <x-confirm-dialog />

        @fluxScripts
    </body>
</html>
