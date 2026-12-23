<div>
    <x-page-header
        :title="__('My badges')"
        :breadcrumbs="[['label' => __('Preferences'), 'url' => route('preferences')], ['label' => __('My badges'), 'url' => null]]"
    />
    <flux:input wire:model.live.debounce.300ms="search" type="search" icon="magnifying-glass" :label="__('Search badges')" class="mb-6 max-w-sm" />
    @if ($awards->isEmpty())
        <x-empty-state icon="trophy" :title="$search === '' ? __('No badges yet') : __('No badge has this name')" />
    @else
        <ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            @foreach ($awards as $award)
                <li wire:key="award-{{ $award->id }}" class="flex flex-col items-center gap-3 rounded-md border border-line bg-surface p-4 text-center">
                    @include('livewire.profile.badge-image', ['badge' => $award->badge, 'class' => 'size-24'])
                    <div>
                        <h2 class="font-bold wrap-anywhere"><a href="{{ route('badges.show', $award->hash) }}" wire:navigate class="text-accent-content hover:underline">{{ $award->badge->name }}</a></h2>
                        <p class="text-sm text-muted">{{ $award->badge->course?->title ?? \App\Settings\Settings::get('site_name') }}</p>
                        <p class="text-sm text-muted"><x-datetime :value="$award->awarded_at" /></p>
                    </div>
                    <flux:button size="sm" class="mt-auto" :icon="$award->is_public ? 'eye' : 'eye-slash'" wire:click="show({{ $award->id }}, {{ $award->is_public ? 'false' : 'true' }})">
                        {{ $award->is_public ? __('Public: make it private') : __('Private: make it public') }}<span class="sr-only">: {{ $award->badge->name }}</span>
                    </flux:button>
                </li>
            @endforeach
        </ul>
        <div class="mt-6">{{ $awards->links() }}</div>
    @endif
</div>
