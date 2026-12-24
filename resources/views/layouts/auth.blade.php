{{-- Sign-in and the pages around it: the site on the left, one form on the right. A phone shows the form only. --}}
@php
    $siteName = \App\Settings\Settings::get('site_name');
    $summary = \App\Settings\Settings::get('welcome_message') ?: \App\Settings\Settings::get('front_summary');
    $picture = \App\Settings\SiteImages::url('login_background');
@endphp
<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head')
    </head>
    <body class="min-h-screen antialiased">
        {{-- A theme can leave out the left side (Theme.php), but not one an administrator filled. --}}
        <div @class(['grid min-h-svh lg:grid-cols-2', 'auth-grid' => ! $picture && ! \App\Settings\Settings::get('welcome_message')])>
            <div class="auth-side relative flex flex-col items-center justify-center gap-6 overflow-hidden bg-accent-active bg-cover bg-center p-12 text-center text-white max-lg:hidden" @if ($picture) style="background-image: linear-gradient(rgb(0 0 0 / .6), rgb(0 0 0 / .6)), url('{{ $picture }}')" @endif>
                @if ($picture)
                    {{-- The picture speaks for itself. --}}
                @elseif ($logo = \App\Settings\SiteImages::url('logo'))
                    <img src="{{ $logo }}" alt="" class="max-h-24 max-w-60 object-contain">
                @else
                    <x-app-logo-icon class="size-24" />
                @endif
                <p class="max-w-md text-[2rem]/[2.375rem] font-bold wrap-anywhere">{{ __('Welcome to :site', ['site' => $siteName]) }}</p>
                @if ($summary)
                    <div class="reading max-w-md text-lg [&_a]:text-white!">{{ \App\Support\Markdown::render($summary) }}</div>
                @else
                    <p class="max-w-md text-lg">{{ __('Your courses, work and marks in one place.') }}</p>
                @endif
            </div>

            <main id="main" class="flex flex-col items-center justify-center bg-surface px-4 py-10">
                <div class="w-full max-w-[400px]">
                    <x-app-logo :href="route('home')" class="mb-8 w-fit" />
                    {{ $slot }}
                    <x-page-help />
                </div>
            </main>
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
