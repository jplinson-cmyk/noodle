<div>
    <x-page-header :title="__('Forum preferences')" :breadcrumbs="[
        ['label' => __('Preferences'), 'url' => Route::has('preferences') ? route('preferences') : null],
        ['label' => __('Forum preferences'), 'url' => null],
    ]" />

    <form wire:submit="save" class="max-w-xl space-y-6">
        <flux:select wire:model="digest" :label="__('Email digest type')" :description:trailing="__('A digest is one email a day in place of one for each post. Announcements always come at once.')">
            <flux:select.option value="none">{{ __('No digest (one email for each post)') }}</flux:select.option>
            <flux:select.option value="full">{{ __('Complete (daily email with full posts)') }}</flux:select.option>
            <flux:select.option value="subjects">{{ __('Subjects (daily email with subjects only)') }}</flux:select.option>
        </flux:select>
        <flux:checkbox wire:model="subscribe" :label="__('When I post in a forum, subscribe me to that discussion')" />
        <flux:checkbox wire:model="track" :label="__('Highlight new posts for me')" :description="__('Forums then count the posts you have not seen yet.')" />
        <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
    </form>
</div>
