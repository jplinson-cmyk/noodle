<x-form-section :title="__('Entries')" open>
    @if (! $activity)
        <flux:text>{{ __('After saving you choose the fields of the entry form.') }}</flux:text>
    @endif
    <flux:checkbox wire:model.live="settings.needs_approval" :label="__('Require approval')" :description="__('Others see an entry once a teacher or assistant approves it.')" />
    @if ($settings['needs_approval'] ?? false)
        <flux:checkbox wire:model="settings.edit_approved" :label="__('Allow changes to approved entries')" :description="__('Without this, students can no longer change or delete their entry once it is approved. A changed entry waits for approval again.')" />
    @endif
    <flux:checkbox wire:model="settings.allows_comments" :label="__('Allow comments on entries')" />
    <flux:input type="number" min="0" max="1000" wire:model="settings.entries_to_complete" :label="__('Entries required for completion')" :description:trailing="__('Used when the activity counts as done after adding entries. 0 and 1 both mean one entry.')" class="max-w-32" />
    <flux:input type="number" min="0" max="1000" wire:model="settings.entries_to_view" :label="__('Entries required before viewing')" :description:trailing="__('How many entries a student adds before they see the entries of others. 0 means none.')" class="max-w-32" />
    <flux:input type="number" min="0" max="1000" wire:model="settings.max_entries" :label="__('Maximum number of entries')" :description:trailing="__('For each student. 0 means no limit.')" class="max-w-32" />
</x-form-section>

<x-form-section :title="__('Read-only period')">
    <flux:text>{{ __('Between these times students can read entries but not add or change them. Leave both empty for no such period.') }}</flux:text>
    <x-datetime-input wire:model="settings.read_only_from" :label="__('Read only from')" />
    <x-datetime-input wire:model="settings.read_only_until" :label="__('Read only until')" />
</x-form-section>
