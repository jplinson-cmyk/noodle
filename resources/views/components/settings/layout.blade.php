@props(['heading', 'subheading' => null])

<div class="grid gap-8 md:grid-cols-[12rem_minmax(0,1fr)]">
    {{-- wire:ignore keeps the current item after a Livewire update, which runs on another route. --}}
    <nav wire:ignore aria-label="{{ __('Settings') }}">
        <ul class="flex gap-1 overflow-x-auto md:flex-col">
            @foreach (['profile.edit' => __('Profile'), 'security.edit' => __('Password'), ...\App\Settings\Settings::get('colour_modes') ? ['appearance.edit' => __('Light or dark')] : []] as $route => $label)
                <li>
                    <a
                        href="{{ route($route) }}"
                        wire:navigate
                        @if (request()->routeIs($route)) aria-current="page" @endif
                        class="pill"
                    >{{ $label }}</a>
                </li>
            @endforeach
        </ul>
    </nav>

    <section class="max-w-lg">
        <h2 class="text-xl/6 font-bold">{{ $heading }}</h2>
        @if ($subheading)
            <p class="mt-1 text-muted">{{ $subheading }}</p>
        @endif
        <div class="mt-6">{{ $slot }}</div>
    </section>
</div>
