<div>
    <x-page-header :title="__('Message preferences')" :breadcrumbs="[
        ['label' => __('Preferences'), 'url' => Route::has('preferences') ? route('preferences') : null],
        ['label' => __('Message preferences'), 'url' => null],
    ]" />

    <form wire:submit="save" class="max-w-xl space-y-6">
        <flux:radio.group wire:model="privacy" :label="__('Who can write to you')" :description="__('Teachers of your courses and site staff can always write to you.')">
            <flux:radio value="contacts" :label="__('My contacts only')" />
            <flux:radio value="courses" :label="__('My contacts and anyone in my courses')" />
        </flux:radio.group>
        <flux:checkbox wire:model="enter" :label="__('Use enter to send')" :description="__('Shift and Enter together start a new line.')" />
        <p><a href="{{ route('preferences.notifications') }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ __('Notification preferences') }}</a></p>
        <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
    </form>

    <h2 class="mt-10 mb-3 text-2xl/7 font-bold">{{ __('Blocked users') }}</h2>
    @if ($blocked->isEmpty())
        <p class="text-muted">{{ __('You have not blocked anyone.') }}</p>
    @else
        <ul class="max-w-xl divide-y divide-line rounded-md border border-line bg-surface">
            @foreach ($blocked as $person)
                <li wire:key="blocked-{{ $person->id }}" class="flex items-center gap-3 px-4 py-3">
                    <x-avatar :user="$person" />
                    <span class="min-w-0 flex-1 truncate">{{ $person->name }}</span>
                    <flux:button size="sm" wire:click="unblock({{ $person->id }})" :aria-label="__('Unblock :name', ['name' => $person->name])">{{ __('Unblock') }}</flux:button>
                </li>
            @endforeach
        </ul>
    @endif
</div>
