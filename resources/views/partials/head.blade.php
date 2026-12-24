@php
    $siteName = \App\Settings\Settings::get('site_name');
    // An admin's own colour. Anything that is not a plain hex colour is ignored.
    $brand = \App\Settings\Settings::get('brand_colour');
    $brand = is_string($brand) && preg_match('/^#[0-9a-f]{6}$/i', $brand) ? $brand : null;
    $theme = \App\Addons\Theme::current();
@endphp
<meta charset="utf-8" />
{{-- Pictures come from this site only, so a picture in a post cannot report who opened it. --}}
<meta http-equiv="Content-Security-Policy" content="img-src 'self' data: blob:">
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="theme-color" content="{{ $theme['light']['surface'] ?? '#ffffff' }}" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="{{ $theme['dark']['surface'] ?? '#343a40' }}" media="(prefers-color-scheme: dark)" />

<title>{{ filled($title ?? null) ? $title.' - '.$siteName : $siteName }}</title>

@if ($favicon = \App\Settings\SiteImages::url('favicon'))
    <link rel="icon" href="{{ $favicon }}">
@else
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' rx='10' fill='%230f6cbf'/%3E%3Cpath d='M9 28V18a5.5 5.5 0 0 1 11 0v4a5.5 5.5 0 0 0 11 0V12' fill='none' stroke='%23fff' stroke-width='4' stroke-linecap='round'/%3E%3C/svg%3E">
@endif

@fonts
@vite(['resources/css/app.css', 'resources/js/app.js'])
@if ($theme)
    <style>{!! \App\Addons\Theme::css() !!}</style>
@endif
@if ($brand)
    <style>
        :root, .dark { --color-accent: {{ $brand }}; --color-accent-hover: color-mix(in srgb, {{ $brand }}, black 20%); --color-accent-active: color-mix(in srgb, {{ $brand }}, black 40%); }
        :root { --color-accent-content: {{ $brand }}; --color-accent-soft: color-mix(in srgb, {{ $brand }}, white 90%); }
        .dark { --color-accent-content: color-mix(in srgb, {{ $brand }}, white 50%); --color-accent-soft: color-mix(in srgb, {{ $brand }}, black 60%); }
    </style>
@endif
<script>
    // An open page asks for news by itself, and EndIdleSession does not count that. It does when somebody typed or clicked here since the last time.
    {
        let active = false;
        ['input', 'keydown', 'pointerdown', 'wheel'].forEach((type) => addEventListener(type, () => (active = true), { capture: true, passive: true }));
        // What happens inside a frame stays there, so somebody in a frame or watching a video counts as busy.
        const busy = () => document.activeElement?.tagName === 'IFRAME' || [...document.querySelectorAll('video, audio')].some((media) => ! media.paused);
        document.addEventListener('livewire:init', () => Livewire.hook('request', ({ options }) => {
            if (active || busy()) options.headers['X-Noodle-Active'] = '1';
            active = false;
        }));
    }
</script>
@if (\App\Settings\Settings::get('colour_modes'))
    <script>
        // Light until the reader chooses. Flux stores nothing for "system", so app.js keeps every choice in noodle.appearance.
        try {
            const choice = localStorage.getItem('noodle.appearance') || 'light';
            if (choice !== 'system' && ! localStorage.getItem('flux.appearance')) localStorage.setItem('flux.appearance', choice);
        } catch (e) {}
    </script>
    @fluxAppearance
@endif
