{{-- Support, policies and who is signed in: a button bottom right, and on a phone a footer at the end of the page. --}}
@php
    $links = array_filter([
        __('Contact site support') => ($email = \App\Settings\Settings::get('support_email')) ? "mailto:{$email}" : null,
        // rescue: the error page prints this too, also when the database is the problem.
        __('Policies') => rescue(fn () => \App\Models\SitePolicy::where('status', 'active')
            ->when(auth()->guest(), fn ($policies) => $policies->where('audience', 'everyone'))
            ->exists(), false, false) ? route('policies.index') : null,
    ]);
    $name = auth()->user()?->name;
@endphp

@if ($links || $name)
    <flux:dropdown position="top" align="end" class="page-help">
        <button type="button" class="flex size-9 items-center justify-center rounded-full border border-line-strong bg-surface font-bold text-ink hover:bg-sunk-strong" aria-label="{{ __('Help') }}">?</button>
        <flux:menu class="min-w-60">
            @foreach ($links as $label => $url)
                <flux:menu.item :href="$url">{{ $label }}</flux:menu.item>
            @endforeach
            @if ($name)
                <p class="px-4 py-1.5 text-sm text-muted">{{ __('You are logged in as :name.', ['name' => $name]) }}</p>
                <form method="POST" action="{{ route('logout') }}">
                    @csrf
                    <flux:menu.item as="button" type="submit" class="w-full cursor-pointer">{{ __('Log out') }}</flux:menu.item>
                </form>
            @endif
        </flux:menu>
    </flux:dropdown>

    <footer class="mt-10 flex flex-col items-start gap-2 border-t border-line pt-4 text-sm text-muted md:hidden print:hidden">
        @foreach ($links as $label => $url)
            <a href="{{ $url }}" class="py-1 text-accent-content underline">{{ $label }}</a>
        @endforeach
        @if ($name)
            <p>{{ __('You are logged in as :name.', ['name' => $name]) }}</p>
            <form method="POST" action="{{ route('logout') }}">
                @csrf
                <button type="submit" class="py-1 text-accent-content underline">{{ __('Log out') }}</button>
            </form>
        @endif
    </footer>
@endif
