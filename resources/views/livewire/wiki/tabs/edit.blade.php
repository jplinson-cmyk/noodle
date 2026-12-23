@if (! $writing)
    <x-alert tone="warning">
        <p>{{ __(':name is writing in this page now. Wait until they have finished, so that nobody loses text.', ['name' => $writer->name ?? __('Someone else')]) }}</p>
        <div class="mt-3 flex flex-wrap gap-2">
            <flux:button size="sm" :href="\App\Wiki\WikiPages::url($activity, $space, $title, 'edit')" wire:navigate>{{ __('Try again') }}</flux:button>
            @if ($canModerate)
                <flux:button size="sm" wire:click="takeOver" wire:confirm="{{ __('Take over this page? The other person may not be able to save their text without checking yours first.') }}">{{ __('Take over') }}</flux:button>
            @endif
        </div>
    </x-alert>
@else
    <form wire:submit="save" class="space-y-4" @if ($page) wire:poll.60s="keepLock" @endif>
        <x-markdown-editor
            :label="__('Page text')"
            :description="__('Write [[Page name]] to link to another page, or [[Page name|other words]] to show other words. Follow a link to a page that does not exist yet to write it.')"
            wire:model="body"
            rows="16"
        />
        <div class="flex flex-wrap gap-3">
            <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            <flux:button wire:click="stopWriting">{{ __('Cancel') }}</flux:button>
        </div>
    </form>
@endif
