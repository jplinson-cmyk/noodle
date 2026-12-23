<div class="space-y-4">
    @if ($hidesPages)
        <x-alert tone="warning">{{ __('Students cannot open some pages of this wiki, because of the group mode or grouping it has now. Nothing is lost: change the group settings back and the pages show again.') }}</x-alert>
    @endif

    @if (count($spaces) > 1)
        <div class="max-w-xs">
            <flux:select wire:model.live="picked" :label="$activity->wiki->mode === 'individual' ? __('Wiki of') : __('Group')">
                @foreach ($spaces as $key => $name)
                    <flux:select.option :value="$key">{{ $name }}</flux:select.option>
                @endforeach
            </flux:select>
        </div>
    @endif

    <x-tabs bare :max="7" :label="__('Wiki page')" :items="collect($tabs)->map(fn ($label, $key) => [
        'label' => $label,
        'url' => \App\Wiki\WikiPages::url($activity, $space, $title, $key),
        'current' => $key === $currentTab,
    ])->values()->all()" />

    <h2 class="text-2xl font-bold wrap-anywhere text-ink">{{ $title }}</h2>

    @unless ($canWrite)
        <p class="text-sm text-muted">{{ __('You can read this wiki, but you cannot change it or comment on it.') }}</p>
    @endunless

    @include("livewire.wiki.tabs.{$shownTab}")
</div>
