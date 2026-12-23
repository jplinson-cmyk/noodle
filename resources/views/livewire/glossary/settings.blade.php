<x-form-section :title="__('Entries')" open>
    <div class="space-y-6">
        <flux:checkbox wire:model="settings.approves_by_default" :label="__('Approve entries by default')" :description="__('Off: an entry from a student stays hidden from the others until a teacher approves it.')" />
        <flux:checkbox wire:model="settings.always_editable" :label="__('Always allow editing')" :description="__('Off: students can change an entry for :n minutes after they add it.', ['n' => App\Glossary\Entries::EDIT_MINUTES])" />
        <flux:checkbox wire:model="settings.allows_duplicates" :label="__('Allow the same concept more than once')" />
        <flux:checkbox wire:model="settings.allows_comments" :label="__('Allow comments on entries')" />
        <flux:checkbox wire:model="settings.auto_links" :label="__('Mark new entries for linking')" :description="__('New entries start with linking switched on.')" />
    </div>
</x-form-section>

<x-form-section :title="__('Appearance')">
    <div class="space-y-6">
        <flux:select wire:model="settings.display_format" :label="__('Display format')">
            @foreach (App\Glossary\GlossaryType::formats() as $value => $name)
                <option value="{{ $value }}">{{ $name }}</option>
            @endforeach
        </flux:select>
        <flux:input wire:model="settings.per_page" type="number" min="1" max="200" class="max-w-40" :label="__('Entries on a page')" />
        <flux:checkbox wire:model="settings.shows_alphabet" :label="__('Show the alphabet')" />
        <flux:checkbox wire:model="settings.shows_all" :label="__('Show the link to all entries')" />
        <flux:checkbox wire:model="settings.shows_special" :label="__('Show the Special link')" :description="__('For entries that start with a number or a sign.')" />
        <flux:checkbox wire:model="settings.allows_print" :label="__('Allow the print view')" :description="__('Teachers can always use it.')" />
    </div>
</x-form-section>
