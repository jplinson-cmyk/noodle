<div>
    <x-page-header :title="__('Agreements to :title', ['title' => $policy->title])" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Policies'), 'url' => route('admin.policies')],
        ['label' => __('Agreements'), 'url' => null],
    ]">{{ __('The current version is :version.', ['version' => $policy->version]) }}</x-page-header>

    <div class="mb-4 flex flex-wrap items-end gap-4">
        <flux:input class="max-w-sm" type="search" wire:model.live.debounce.300ms="search" :label="__('Name or email')" />
        <flux:select class="max-w-xs" wire:model.live="show" :label="__('Show')">
            <option value="agreed">{{ __('People who agreed') }}</option>
            <option value="missing">{{ __('People who have not agreed to the current version') }}</option>
        </flux:select>
    </div>

    @if ($rows->isEmpty())
        <x-empty-state icon="users" :title="__('No one matches')" />
    @else
        <x-table :aria-label="__('Agreements')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Email address') }}</th>
                @unless ($missing)
                    <th scope="col">{{ __('Version') }}</th>
                    <th scope="col">{{ __('Agreed on') }}</th>
                @endunless
            </x-slot:head>
            @foreach ($rows as $row)
                @php $person = $missing ? $row : $row->user; @endphp
                <tr wire:key="row-{{ $row->id }}">
                    <th scope="row"><flux:link :href="route('admin.users.edit', $person)" wire:navigate>{{ $person->name }}</flux:link></th>
                    <td>{{ $person->email }}</td>
                    @unless ($missing)
                        <td>{{ $row->version }}</td>
                        <td><x-datetime :value="$row->agreed_at" /></td>
                    @endunless
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$rows" class="mt-4" />
    @endif
</div>
