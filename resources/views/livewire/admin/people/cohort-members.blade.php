<div>
    <x-page-header :title="__('Members of :name', ['name' => $cohort->name])" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Cohorts'), 'url' => route('admin.cohorts')],
        ['label' => $cohort->name, 'url' => null],
    ]">{{ $cohort->description }}</x-page-header>

    <div class="grid items-start gap-6 lg:grid-cols-2">
        @foreach ([
            ['title' => __('Current users'), 'people' => $members, 'search' => 'searchIn', 'model' => 'removing', 'action' => 'remove', 'button' => __('Remove'), 'icon' => 'minus', 'empty' => __('Nobody here.')],
            ['title' => __('Potential users'), 'people' => $others, 'search' => 'searchOut', 'model' => 'adding', 'action' => 'add', 'button' => __('Add'), 'icon' => 'plus', 'empty' => __('Nobody else matches.')],
        ] as $list)
            <x-card wire:key="{{ $list['action'] }}">
                <form wire:submit="{{ $list['action'] }}" class="flex flex-col gap-4">
                    <h2 class="text-lg font-bold">{{ $list['title'] }} ({{ $list['people']->total() }})</h2>
                    <flux:input type="search" wire:model.live.debounce.300ms="{{ $list['search'] }}" :label="__('Name or email')" />
                    @if ($list['people']->isEmpty())
                        <p class="text-muted">{{ $list['empty'] }}</p>
                    @else
                        <ul class="divide-y divide-line">
                            @foreach ($list['people'] as $person)
                                <li wire:key="{{ $list['action'] }}-{{ $person->id }}" class="py-2">
                                    <flux:checkbox wire:model="{{ $list['model'] }}" value="{{ $person->id }}" :label="$person->name" :description="$person->email" />
                                </li>
                            @endforeach
                        </ul>
                        <flux:pagination :paginator="$list['people']" />
                        <div><flux:button type="submit" :icon="$list['icon']" x-bind:disabled="$wire.{{ $list['model'] }}.length === 0">{{ $list['button'] }}</flux:button></div>
                    @endif
                </form>
            </x-card>
        @endforeach
    </div>
</div>
