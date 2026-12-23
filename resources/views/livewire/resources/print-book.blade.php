<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head', ['title' => $activity->title])
    </head>
    <body class="min-h-screen antialiased">
        <main class="mx-auto max-w-3xl space-y-8 p-6">
            <div class="print:hidden">
                <flux:button variant="primary" icon="printer" onclick="window.print()">{{ __('Print') }}</flux:button>
            </div>

            <header>
                <p class="text-muted">{{ $activity->course->title }}</p>
                <h1 class="text-3xl font-bold wrap-anywhere">{{ $activity->title }}</h1>
            </header>

            @if ($whole)
                @if ($activity->intro)
                    <x-markdown :text="$activity->intro" />
                @endif

                <nav aria-label="{{ __('Table of contents') }}">
                    <h2 class="mb-2 text-xl font-bold">{{ __('Table of contents') }}</h2>
                    <ul class="space-y-1">
                        @foreach ($rows as $row)
                            <li @class(['ps-5' => $row['chapter']->is_subchapter])>
                                <a href="#chapter-{{ $row['chapter']->id }}">{{ $book->numbering === 'numbers' ? $row['number'] : '' }} {{ $row['chapter']->title }}</a>
                            </li>
                        @endforeach
                    </ul>
                </nav>
            @endif

            @foreach ($rows as $row)
                <section id="chapter-{{ $row['chapter']->id }}" class="space-y-4">
                    @unless ($book->custom_titles)
                        <h2 class="text-2xl font-bold wrap-anywhere">{{ $book->numbering === 'numbers' ? $row['number'] : '' }} {{ $row['chapter']->title }}</h2>
                    @endunless
                    <x-markdown :text="$row['chapter']->body" />
                </section>
            @endforeach
        </main>
        @fluxScripts
    </body>
</html>
