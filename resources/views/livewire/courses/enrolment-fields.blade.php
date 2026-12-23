{{-- Status and dates of one enrolment. --}}
<flux:select wire:model="newStatus" :label="__('Status')">
    <option value="active">{{ __('Active') }}</option>
    <option value="suspended">{{ __('Suspended') }}</option>
</flux:select>
<x-datetime-input wire:model="starts" :label="__('Enrolment starts')" :description="__('Empty means at once.')" />
<x-datetime-input wire:model="ends" :label="__('Enrolment ends')" :description="__('Empty means never.')" />
