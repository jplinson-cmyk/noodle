<x-form-section :title="__('Points')" open>
    <div class="space-y-6">
        <p class="text-muted">{{ __('The percentage of a student is the points they have out of the most they could have. "Excused" never counts, neither for nor against them.') }}</p>
        <flux:input wire:model="settings.points_present" inputmode="decimal" class="max-w-40" :label="__('Points for present')" required />
        <flux:input wire:model="settings.points_late" inputmode="decimal" class="max-w-40" :label="__('Points for late')" required />
        <flux:input wire:model="settings.points_absent" inputmode="decimal" class="max-w-40" :label="__('Points for absent')" required />
    </div>
</x-form-section>

<x-form-section :title="__('Grade')" :open="(bool) ($settings['graded'] ?? false)">
    <div class="space-y-6">
        <flux:checkbox wire:model.live="settings.graded" :label="__('Use the percentage as a grade')" :description="__('It goes to the gradebook and changes with every register.')" />
        @if ($settings['graded'] ?? false)
            <flux:input wire:model="settings.pass_points" inputmode="decimal" class="max-w-40" :label="__('Grade to pass (optional)')" :description="__('From 0 to 100.')" />
        @endif
    </div>
</x-form-section>
