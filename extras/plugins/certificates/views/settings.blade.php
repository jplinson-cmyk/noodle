<x-form-section :title="__('What it says')" open>
    <flux:input wire:model="settings.title" :label="__('Title on the certificate')" maxlength="200" required />
    <x-markdown-editor wire:model="settings.body" :label="__('Text')" maxlength="600" required
        :description="__('These words are filled in for each student: {name}, {course}, {date} and {grade}. Text after ## becomes large.')" />
    <flux:checkbox wire:model="settings.shows_grade" :label="__('Print the course grade')"
        :description="__('The total of the marks the student can see on that day. It gets its own line, or takes the place of {grade} in the text.')" />
    <div class="grid gap-4 sm:grid-cols-2">
        <flux:input wire:model="settings.signer_name" :label="__('Name of who signs')" maxlength="100" />
        <flux:input wire:model="settings.signer_role" :label="__('Role of who signs')" :placeholder="__('Teacher')" maxlength="100" />
    </div>
</x-form-section>

<x-form-section :title="__('How it looks')" open>
    <div class="grid gap-4 sm:grid-cols-2">
        <flux:select wire:model="settings.design" :label="__('Design')">
            <flux:select.option value="frame">{{ __('Plain frame') }}</flux:select.option>
            <flux:select.option value="ribbon">{{ __('Ribbon') }}</flux:select.option>
            <flux:select.option value="band">{{ __('Side band') }}</flux:select.option>
        </flux:select>
        <flux:select wire:model="settings.orientation" :label="__('Paper')">
            <flux:select.option value="landscape">{{ __('A4, lying down') }}</flux:select.option>
            <flux:select.option value="portrait">{{ __('A4, standing up') }}</flux:select.option>
        </flux:select>
    </div>
    <flux:text>{{ __('The logo of the site is printed on it when there is one. After saving you see an example.') }}</flux:text>
</x-form-section>

<x-form-section :title="__('When students get it')" open>
    <flux:select wire:model="settings.waits_for" :label="__('Students get it')">
        <flux:select.option value="access">{{ __('As soon as they can open this activity') }}</flux:select.option>
        <flux:select.option value="course">{{ __('When they have finished the whole course') }}</flux:select.option>
    </flux:select>
    <flux:text>{{ __('Under "Restrict access" you choose what has to be done before the activity opens. After a finished course the certificate is made by itself and the student gets a message. For that, course completion has to be on, and the completion of this activity has to be "None".') }}</flux:text>
</x-form-section>
