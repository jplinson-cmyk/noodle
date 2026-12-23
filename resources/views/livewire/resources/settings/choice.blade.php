<x-form-section :title="__('Options')" open>
    <flux:text>{{ __('Write the question in the description above. Leave a row empty to skip it.') }}</flux:text>

    <flux:checkbox wire:model="settings.allow_update" :label="__('Allow choice to be updated')" />
    <flux:checkbox wire:model="settings.multiple" :label="__('Allow more than one choice to be selected')" />
    <flux:checkbox wire:model.live="settings.limit_answers" :label="__('Limit the number of responses allowed')" :description="__('With separate or visible groups, each group has the full limit for itself.')" />

    @foreach ($settings['options'] as $index => $option)
        <div class="grid gap-x-4 gap-y-2 sm:grid-cols-[1fr_auto]" data-stacked wire:key="option-{{ $index }}">
            <flux:input wire:model="settings.options.{{ $index }}.text" :label="__('Option :number', ['number' => $index + 1])" maxlength="500" />
            @if ($settings['limit_answers'])
                <flux:input wire:model="settings.options.{{ $index }}.max_answers" type="number" min="0" max="100000" class="sm:w-32"
                    :label="__('Limit :number', ['number' => $index + 1])" :description:trailing="__('0 means no limit')" />
            @endif
        </div>
    @endforeach

    @error('settings.options')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror

    <div>
        <flux:button size="sm" icon="plus" x-on:click="$wire.set('settings.options', [...$wire.settings.options, ...Array(3).fill({ id: null, text: '', max_answers: 0 })])">{{ __('Add 3 more options') }}</flux:button>
    </div>
</x-form-section>

<x-form-section :title="__('Display and results')">
    <flux:select wire:model="settings.layout" :label="__('Display mode for the options')">
        <flux:select.option value="vertical">{{ __('Display vertically') }}</flux:select.option>
        <flux:select.option value="horizontal">{{ __('Display horizontally') }}</flux:select.option>
    </flux:select>
    <flux:select wire:model="settings.publish" :label="__('Publish results')">
        <flux:select.option value="never">{{ __('Do not publish results to students') }}</flux:select.option>
        <flux:select.option value="answered">{{ __('Show results to students after they answer') }}</flux:select.option>
        <flux:select.option value="closed">{{ __('Show results to students only after the choice is closed') }}</flux:select.option>
        <flux:select.option value="always">{{ __('Always show results to students') }}</flux:select.option>
    </flux:select>
    <flux:select wire:model="settings.show_names" :label="__('Privacy of results')">
        <flux:select.option value="0">{{ __('Publish anonymous results, do not show student names') }}</flux:select.option>
        <flux:select.option value="1">{{ __('Publish full results, showing names and their choices') }}</flux:select.option>
    </flux:select>
    <flux:checkbox wire:model="settings.show_unanswered" :label="__('Show column for unanswered')" />
    <flux:checkbox wire:model="settings.include_inactive" :label="__('Include responses from people who left the course')" />
</x-form-section>
