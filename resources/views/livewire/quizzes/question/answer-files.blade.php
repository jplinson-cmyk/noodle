@use('App\Quizzes\EssayFiles')
<div class="mt-4 space-y-3">
    @if ($files)
        <ul class="divide-y divide-line rounded-lg border border-line bg-surface" aria-label="{{ __('Your files') }}">
            @foreach ($files as $file)
                <li wire:key="file-{{ $file['id'] }}" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 text-sm">
                    <flux:icon.paper-clip variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                    <a href="{{ EssayFiles::url($file['id']) }}" class="min-w-0 flex-1 text-accent-content wrap-anywhere hover:underline">{{ $file['name'] }}</a>
                    @if ($textBox)
                        @php
                            $isPicture = in_array(Str::lower(pathinfo($file['name'], PATHINFO_EXTENSION)), ['jpg', 'jpeg', 'png', 'gif', 'webp'], true);
                            $link = ($isPicture ? '!' : '').'['.addcslashes($file['name'], '[]\\').']('.EssayFiles::url($file['id']).')';
                        @endphp
                        <button type="button" class="rounded-sm text-accent-content hover:underline" aria-label="{{ __('Put :file in the text', ['file' => $file['name']]) }}"
                            x-data x-on:click="let box = document.getElementById({{ Js::from($textBox) }}); if (box) { box.setRangeText({{ Js::from($link) }}, box.selectionStart, box.selectionEnd, 'end'); box.dispatchEvent(new Event('input', { bubbles: true })); box.focus() }">{{ __('Put in the text') }}</button>
                    @endif
                    <button type="button" wire:click="removeFile({{ $file['id'] }})" wire:confirm="{{ __('Remove this file from your answer?') }}" class="rounded-sm text-danger hover:underline" aria-label="{{ __('Remove :file', ['file' => $file['name']]) }}">{{ __('Remove') }}</button>
                </li>
            @endforeach
        </ul>
    @endif

    <x-file-input wire:model="uploads" id="files-{{ $answerId }}" multiple :label="__('Add files')" :description="EssayFiles::describe($question)" />
    @foreach ($errors->get('uploads.*') as $messages)
        <p role="alert" class="text-sm font-medium text-danger">{{ $messages[0] }}</p>
    @endforeach
</div>
