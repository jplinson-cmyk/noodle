@php($started = $activity !== null && \App\Wiki\WikiType::isStarted($activity))

<x-form-section :title="__('Wiki')" open>
    <flux:select
        wire:model="settings.mode"
        :label="__('Wiki mode')"
        :description:trailing="$started ? __('This stays as it is, because people have already written pages.') : __('Collaborative: everyone, or each group when you use groups, writes the same pages. Individual: each student has their own wiki, which only they and staff can see.')"
        :disabled="$started"
    >
        <flux:select.option value="collaborative">{{ __('Collaborative wiki') }}</flux:select.option>
        <flux:select.option value="individual">{{ __('Individual wiki') }}</flux:select.option>
    </flux:select>
    <flux:input
        wire:model="settings.first_page"
        :label="__('First page name')"
        :description:trailing="$activity ? __('The first page keeps its name.') : __('Everyone starts here. You cannot change this name later.')"
        :disabled="$activity !== null"
        maxlength="{{ \App\Wiki\WikiPages::TITLE_LENGTH }}"
        :required="$activity === null"
    />
</x-form-section>
