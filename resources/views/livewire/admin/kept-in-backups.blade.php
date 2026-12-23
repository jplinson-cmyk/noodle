<p class="text-muted">
    {{ __('Course backups and site backups made before this still hold the personal details. They are not deleted for you.') }}
    <flux:link :href="route('admin.backups')" wire:navigate>{{ __('Delete course backups') }}</flux:link>
</p>
