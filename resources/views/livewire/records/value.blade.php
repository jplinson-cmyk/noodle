{{-- One answer. Expects $field and $record with its values and files. Also used inside a teacher's template. --}}
@php
    $value = $record->values->firstWhere('record_field_id', $field->id)?->value;
    $isFile = in_array($field->type, App\Records\Fields::FILES, true);
    $file = $isFile ? $record->files->find((int) $value) : null;
    $link = 'text-accent-content underline underline-offset-4 wrap-anywhere';
@endphp
@if ($value === null || ($isFile && ! $file))
<span class="text-muted">&ndash;</span>
@elseif ($field->type === 'textarea')
<x-markdown :text="$value" />
@elseif ($field->type === 'date')
<time datetime="{{ $value }}">{{ App\Records\Fields::date($value) }}</time>
@elseif (in_array($field->type, App\Records\Fields::SEVERAL, true))
<span class="wrap-anywhere">{{ implode(', ', App\Records\Fields::several($value)) }}</span>
@elseif ($field->type === 'url')
<a href="{{ $value }}" target="_blank" rel="noopener noreferrer nofollow" class="{{ $link }}">{{ $value }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
@elseif ($field->type === 'location')
<a href="https://www.openstreetmap.org/?{{ http_build_query(array_combine(['mlat', 'mlon'], explode(', ', $value))) }}" target="_blank" rel="noopener noreferrer" class="{{ $link }}">{{ $value }}<span class="sr-only"> {{ __('(map, opens in a new tab)') }}</span></a>
@elseif ($field->type === 'picture')
<a href="{{ $file->url() }}" target="_blank" class="inline-block"><img src="{{ $file->url() }}" alt="{{ $field->name }}: {{ pathinfo($file->name, PATHINFO_FILENAME) }}" loading="lazy" class="max-h-72 max-w-full rounded-md"></a>
@elseif ($field->type === 'file')
<a href="{{ $file->url() }}" target="_blank" class="{{ $link }}">{{ $file->name }} ({{ $file->sizeLabel() }})<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
@else
<span class="wrap-anywhere">{{ $value }}</span>
@endif
