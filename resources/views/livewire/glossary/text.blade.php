{{-- Markdown with the glossary words of the course linked. Needs $text and $course. Optional: $except (the entry it belongs to), $class. --}}
<div @class(['reading', $class ?? ''])>{{ App\Glossary\AutoLink::render($text, $course, auth()->user(), $except ?? null) }}</div>
