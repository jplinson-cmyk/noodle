<div>
    <x-page-header :title="__('My certificates')" />

    @if ($rows->isEmpty())
        <x-empty-state icon="trophy" :title="__('No certificates yet')">{{ __('Some courses give a certificate. When you get one, it stays here, also after you leave the course.') }}</x-empty-state>
    @else
        <x-table :aria-label="__('My certificates')">
            <x-slot:head>
                <th scope="col">{{ __('Course') }}</th>
                <th scope="col">{{ __('Received') }}</th>
                <th scope="col">{{ __('Certificate') }}</th>
            </x-slot:head>
            @foreach ($rows as $issued)
                <tr wire:key="certificate-{{ $issued->id }}">
                    <th scope="row" class="min-w-40 wrap-anywhere">{{ $issued->course_title }}</th>
                    <td class="whitespace-nowrap">{{ $issued->day() }}</td>
                    <td>
                        @if ($issued->withdrawn_at)
                            <x-badge tone="warning">{{ __('Withdrawn') }}</x-badge>
                        @else
                            <flux:button size="sm" icon="printer" :href="route('certificates.print', $issued)">{{ __('Open') }}<span class="sr-only">: {{ $issued->course_title }}</span></flux:button>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$rows" class="mt-4" />
    @endif
</div>
