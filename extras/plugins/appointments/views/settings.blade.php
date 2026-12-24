<x-form-section :title="__('Booking')" open>
    <div class="space-y-6">
        <flux:input type="number" min="1" max="100" wire:model="settings.max_bookings" :label="__('Times one student can book')" />
        <flux:input type="number" min="0" max="720" wire:model="settings.cancel_hours" :label="__('Cancel until this many hours before')" :description="__('24 is one day. With 0 a student can cancel until the start.')" />
        <flux:checkbox wire:model="settings.shows_names" :label="__('Students see who else booked')" :description="__('Useful for times that several people share. With separate groups they see only their own group.')" />
        <p class="text-muted">{{ __('You add the times themselves on the page of the activity, after you save this.') }}</p>
    </div>
</x-form-section>
