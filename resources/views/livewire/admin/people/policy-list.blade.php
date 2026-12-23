<div>
    <x-page-header :title="__('Policies')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Policies'), 'url' => null],
    ]">
        {{ __('Texts people agree to before they use the site.') }}
        <x-slot:actions><flux:button variant="primary" icon="plus" :href="route('admin.policies.create')" wire:navigate>{{ __('New policy') }}</flux:button></x-slot:actions>
    </x-page-header>

    <flux:error name="policy" class="mb-4" />

    @if ($policies->isEmpty())
        <x-empty-state icon="document-text" :title="__('No policies yet')">{{ __('Nobody is asked to agree to anything.') }}</x-empty-state>
    @else
        <x-table :aria-label="__('Policies')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Type') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Who can read it') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col">{{ __('Version') }}</th>
                <th scope="col">{{ __('Agreements') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($policies as $policy)
                <tr wire:key="policy-{{ $policy->id }}">
                    <th scope="row">
                        <flux:link :href="route('admin.policies.edit', $policy)" wire:navigate>{{ $policy->title }}</flux:link>
                        <span class="block text-sm font-normal text-muted">{{ $policy->optional ? __('Optional') : __('Everyone has to agree') }}</span>
                    </th>
                    <td class="max-sm:hidden">{{ __(\App\Models\SitePolicy::TYPES[$policy->type]) }}</td>
                    <td class="max-sm:hidden">{{ $policy->audience === 'everyone' ? __('Everyone') : __('Signed in') }}</td>
                    <td><x-badge :tone="$policy->status === 'active' ? 'success' : 'neutral'">{{ __(\App\Models\SitePolicy::STATUSES[$policy->status]) }}</x-badge></td>
                    <td>{{ $policy->version }}</td>
                    <td><flux:link :href="route('admin.policies.agreements', $policy)" wire:navigate>{{ $policy->agreed_count }}<span class="sr-only"> {{ __('people agreed to :title', ['title' => $policy->title]) }}</span></flux:link></td>
                    <td>
                        @if ($policy->status === 'active')
                            <flux:button size="sm" wire:click="deactivate({{ $policy->id }})">{{ __('Switch off') }}<span class="sr-only"> {{ $policy->title }}</span></flux:button>
                        @else
                            <flux:button size="sm" wire:click="activate({{ $policy->id }})" wire:confirm="{{ $policy->optional ? __('Switch on :title?', ['title' => $policy->title]) : __('Switch on :title? Everyone, you too, has to agree before they can go on.', ['title' => $policy->title]) }}">{{ __('Switch on') }}<span class="sr-only"> {{ $policy->title }}</span></flux:button>
                        @endif
                        @if ($policy->agreements_count === 0)
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $policy->id }})" wire:confirm="{{ __('Delete :title? This cannot be undone.', ['title' => $policy->title]) }}" :aria-label="__('Delete :title', ['title' => $policy->title])" />
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif
</div>
