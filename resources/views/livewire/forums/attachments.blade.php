{{-- File field of a post. Expects $forum and the TakesFiles trait. $kept is how many files the post already has. --}}
@if ($forum->max_attachments - ($kept ?? 0) > 0)
    <x-file-input wire:model="uploads" multiple :label="__('Attachment')"
        :description="trans_choice('One file of up to :size.|Up to :count files of :size each.', $forum->max_attachments - ($kept ?? 0), ['size' => App\Forums\ForumType::sizeLabel($forum->max_attachment_kb)])" />
    @foreach ($errors->get('uploads.*') as $messages)
        <p role="alert" class="text-sm font-medium text-danger">{{ $messages[0] }}</p>
    @endforeach
    @if ($uploads)
        <ul class="divide-y divide-line rounded-lg border border-line bg-surface" aria-label="{{ __('Files to attach') }}">
            @foreach ($uploads as $index => $upload)
                <li wire:key="upload-{{ $index }}" class="flex items-center gap-3 px-4 py-2 text-sm">
                    <flux:icon.paper-clip variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                    <span class="min-w-0 flex-1 truncate">{{ $upload->getClientOriginalName() }}</span>
                    <flux:button size="sm" variant="ghost" icon="x-mark" wire:click="discardUpload({{ $index }})" :aria-label="__('Remove :name', ['name' => $upload->getClientOriginalName()])" />
                </li>
            @endforeach
        </ul>
    @endif
@endif
