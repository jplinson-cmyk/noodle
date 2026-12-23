<div>
    <x-page-header :title="__('Security checks')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Reports'), 'url' => route('admin.index', ['tab' => 'reports'])],
        ['label' => __('Security checks'), 'url' => null],
    ]" />

    <x-table :aria-label="__('Security checks')">
        <x-slot:head>
            <th scope="col">{{ __('Status') }}</th>
            <th scope="col">{{ __('Check') }}</th>
            <th scope="col">{{ __('Details') }}</th>
        </x-slot:head>
        @foreach ($checks as $check)
            @php
                [$tone, $icon, $word] = match ($check['status']) {
                    'ok' => ['success', 'check-circle', __('OK')],
                    'warning' => ['warning', 'exclamation-triangle', __('Warning')],
                    default => ['danger', 'exclamation-circle', __('Critical')],
                };
            @endphp
            <tr wire:key="check-{{ $check['key'] }}">
                <td><x-badge :$tone><flux:icon :name="$icon" variant="micro" aria-hidden="true" /> {{ $word }}</x-badge></td>
                <th scope="row">{{ $check['title'] }}</th>
                <td>
                    {{ $check['detail'] }}
                    @if ($check['url'] && $check['status'] !== 'ok')
                        <a href="{{ $check['url'] }}" wire:navigate class="text-accent-content hover:underline" aria-label="{{ __('Fix this: :check', ['check' => $check['title']]) }}">{{ __('Fix this') }}</a>
                    @endif
                </td>
            </tr>
        @endforeach
    </x-table>
</div>
