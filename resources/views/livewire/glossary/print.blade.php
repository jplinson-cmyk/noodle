<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head', ['title' => $activity->title])
    </head>
    <body class="min-h-screen antialiased">
        <main class="mx-auto max-w-3xl space-y-6 p-6">
            <div class="print:hidden">
                <flux:button variant="primary" icon="printer" onclick="window.print()">{{ __('Print') }}</flux:button>
            </div>
            <header>
                <p class="text-muted">{{ $activity->course->title }}</p>
                <h1 class="text-3xl font-bold wrap-anywhere">{{ $activity->title }}</h1>
            </header>
            @forelse ($entries as $entry)
                <article class="break-inside-avoid">
                    <h2 class="text-xl font-bold wrap-anywhere">{{ $entry->concept }}</h2>
                    @if ($withAuthor)
                        <p class="text-sm text-muted">{{ __('By :name', ['name' => $entry->user->name]) }}</p>
                    @endif
                    <x-markdown :text="$entry->definition" />
                    @if ($entry->aliases->isNotEmpty())
                        <p class="text-sm text-muted">{{ __('Keywords: :words', ['words' => $entry->aliases->pluck('name')->implode(', ')]) }}</p>
                    @endif
                </article>
            @empty
                <p>{{ __('No entries yet.') }}</p>
            @endforelse
        </main>
        @fluxScripts
    </body>
</html>
