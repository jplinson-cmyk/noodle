<div>
    <x-page-header :title="__('Setting changes')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Reports'), 'url' => route('admin.index', ['tab' => 'reports'])],
        ['label' => __('Setting changes'), 'url' => null],
    ]" />

    @if ($changes->isEmpty())
        <x-empty-state icon="clipboard-document-list" :title="__('No setting has changed yet')" />
    @else
        <x-table :aria-label="__('Setting changes')">
            <x-slot:head>
                <th scope="col">{{ __('Time') }}</th>
                <th scope="col">{{ __('Who') }}</th>
                <th scope="col">{{ __('Setting') }}</th>
                <th scope="col">{{ __('Old value') }}</th>
                <th scope="col">{{ __('New value') }}</th>
            </x-slot:head>
            @foreach ($changes as $change)
                <tr wire:key="change-{{ $change['id'] }}">
                    <td class="whitespace-nowrap"><x-datetime :value="$change['at']" /></td>
                    <td>{{ $change['who'] }}</td>
                    <td>{{ $change['setting'] }}</td>
                    <td class="wrap-anywhere">{{ Str::limit($change['old'], 300) }}</td>
                    <td class="wrap-anywhere">{{ Str::limit($change['new'], 300) }}</td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$changes" class="mt-4" />
    @endif
</div>
