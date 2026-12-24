<div>
    @include('livewire.activities.header', ['heading' => __('Certificates given')])

    @include('livewire.groups.picker', ['activity' => $activity])

    @if ($rows->total() === 0)
        <x-empty-state icon="trophy" :title="__('Nobody has this certificate yet')" />
    @else
        @if ($teacher)
            <div class="mb-4 flex justify-end">
                <flux:dropdown align="end">
                    <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
                    <flux:menu>
                        @foreach (['csv', 'xlsx'] as $format)
                            <flux:menu.item wire:click="downloadTable('{{ $format }}')">{{ __(App\People\Download::FORMATS[$format]) }}</flux:menu.item>
                        @endforeach
                    </flux:menu>
                </flux:dropdown>
            </div>
        @endif

        <x-table :aria-label="__('Certificates given')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Received') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($rows as $issued)
                @php($name = $issued->user->name)
                <tr wire:key="issued-{{ $issued->id }}">
                    <th scope="row" class="min-w-40 wrap-anywhere"><span class="flex items-center gap-2"><x-avatar :user="$issued->user" /> {{ $name }}</span></th>
                    <td class="whitespace-nowrap"><x-datetime :value="$issued->issued_at" /></td>
                    <td>
                        @if ($issued->withdrawn_at)
                            <x-badge tone="warning">{{ __('Withdrawn') }}</x-badge>
                        @else
                            <x-badge tone="success">{{ __('Valid') }}</x-badge>
                        @endif
                    </td>
                    <td>
                        <div class="flex justify-end gap-2">
                            @if ($issued->prints())
                                <flux:button size="sm" :href="route('certificates.print', $issued)">{{ __('Open') }}<span class="sr-only">: {{ $name }}</span></flux:button>
                            @endif
                            @if ($teacher && $issued->withdrawn_at)
                                <flux:button size="sm" wire:click="giveBack({{ $issued->id }})">{{ __('Give back') }}<span class="sr-only">: {{ $name }}</span></flux:button>
                            @elseif ($teacher)
                                <flux:button size="sm" wire:click="withdraw({{ $issued->id }})" wire:confirm="{{ __('Withdraw the certificate of :name? The student cannot open it any more, and the check page says that it is not valid.', ['name' => $name]) }}">{{ __('Withdraw') }}<span class="sr-only">: {{ $name }}</span></flux:button>
                            @endif
                        </div>
                    </td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$rows" class="mt-4" />
    @endif
</div>
