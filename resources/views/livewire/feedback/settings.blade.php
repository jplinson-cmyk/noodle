<x-form-section :title="__('Questions and answers')" open>
    <div class="space-y-6">
        <flux:select wire:model.boolean="settings.is_anonymous" :label="__('Record user names')">
            <option value="true">{{ __('Anonymous: nobody sees who answered') }}</option>
            <option value="false">{{ __('Names are recorded and shown with the answers') }}</option>
        </flux:select>
        <flux:checkbox wire:model="settings.allows_many" :label="__('Allow multiple submissions')" :description="__('People can answer as often as they like. Each time counts as a new response.')" />
        <flux:checkbox wire:model="settings.notifies_staff" :label="__('Notify teachers of each submission')" />
        <flux:checkbox wire:model="settings.numbers_questions" :label="__('Number questions automatically')" />
    </div>
</x-form-section>

<x-form-section :title="__('After submission')">
    <div class="space-y-6">
        <flux:checkbox wire:model="settings.shows_analysis" :label="__('Show the analysis page')" :description="__('People who have answered can see the results of everyone together.')" />
        <x-markdown-editor wire:model="settings.completion_message" :label="__('Completion message')" rows="4" />
        <flux:input wire:model="settings.next_url" type="url" :label="__('Link for the Continue button')" :description="__('Leave blank to go back to the course.')" placeholder="https://" />
    </div>
</x-form-section>
