@php $heading = $announcement ? __('Add an announcement') : __('Add discussion topic'); @endphp

<div>
    @include('livewire.activities.header')

    @include('livewire.forums.allowance')

    <form wire:submit="save">
        <x-form-section :title="__('Your new topic')" open>
            <div class="space-y-6">
                <flux:input wire:model="title" :label="__('Subject')" required maxlength="200" />
                <x-markdown-editor :label="__('Message')" wire:model="body" required />
                @include('livewire.forums.attachments')
                @if ($groups->isNotEmpty())
                    <flux:select wire:model="group" :label="__('Group')">
                        @if ($staff)
                            <flux:select.option value="">{{ __('All participants') }}</flux:select.option>
                        @endif
                        @foreach ($groups as $choice)
                            <flux:select.option :value="$choice->id">{{ $choice->name }}</flux:select.option>
                        @endforeach
                    </flux:select>
                @endif
                @if ($canChoose)
                    <flux:checkbox wire:model="subscribe" :label="__('Send me notifications of new posts in this discussion')" />
                @endif
                @if ($staff)
                    <flux:checkbox wire:model="pinned" :label="__('Pinned')" />
                    @unless ($announcement)
                        <flux:checkbox wire:model="mailNow" :label="__('Send forum post notifications with no editing-time delay')" />
                    @endunless
                @endif
            </div>
        </x-form-section>

        @if ($staff)
            <x-form-section :title="__('Display period')">
                <div class="space-y-6">
                    <x-datetime-input wire:model="displayFrom" :label="__('Display start')" />
                    <x-datetime-input wire:model="displayUntil" :label="__('Display end')" />
                    <flux:text>{{ __('Outside these dates only staff see the discussion.') }}</flux:text>
                </div>
            </x-form-section>
        @endif

        <div class="mt-6 flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Post to forum') }}</flux:button>
            <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
