{{-- Shows a file inside the page. Expects $file (not of kind "other") and $label. --}}
@switch($file->kind())
    @case('image')
        <img src="{{ route('files.show', $file) }}" alt="{{ $label }}" class="max-h-[80vh] max-w-full rounded-md">
        @break
    @case('video')
        <video src="{{ route('files.play', $file) }}" controls preload="metadata" aria-label="{{ $label }}" class="max-h-[80vh] w-full rounded-md bg-black"></video>
        @break
    @case('audio')
        <audio src="{{ route('files.play', $file) }}" controls preload="metadata" aria-label="{{ $label }}" class="w-full"></audio>
        @break
    @case('pdf')
        <iframe src="{{ route('files.show', $file) }}" title="{{ $label }}" class="h-[80vh] w-full rounded-md border border-line bg-surface"></iframe>
        @break
@endswitch
