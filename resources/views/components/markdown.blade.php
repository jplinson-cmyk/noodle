@props(['text'])

<div {{ $attributes->class('reading') }}>{{ \App\Support\Markdown::render($text) }}</div>
