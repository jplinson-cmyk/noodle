<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="robots" content="noindex">
        <title>{{ $title }}</title>
    </head>
    <body>
        <form id="launch" method="post" action="{{ $url }}">
            @foreach ($fields as $name => $value)
                <input type="hidden" name="{{ $name }}" value="{{ $value }}">
            @endforeach
            <noscript><button type="submit">{{ __('Open :title', ['title' => $title]) }}</button></noscript>
        </form>
        <script>document.getElementById('launch').submit()</script>
    </body>
</html>
