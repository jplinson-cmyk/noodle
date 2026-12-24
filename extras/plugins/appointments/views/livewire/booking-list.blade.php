<div>
    @include('livewire.activities.header', ['heading' => __('Bookings')])

    @include('livewire.groups.picker', ['activity' => $activity])

    <div class="mb-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="{{ __('Which bookings') }}" class="flex flex-1 gap-1">
            <button type="button" wire:click="$set('earlier', false)" aria-pressed="{{ $earlier ? 'false' : 'true' }}" @class(['pill', 'is-current' => ! $earlier])>{{ __('Today and later') }}</button>
            <button type="button" wire:click="$set('earlier', true)" aria-pressed="{{ $earlier ? 'true' : 'false' }}" @class(['pill', 'is-current' => $earlier])>{{ __('Earlier') }}</button>
        </div>
        @if ($any)
            <flux:dropdown align="end">
                <flux:button icon="arrow-down-tray" icon:trailing="chevron-down">{{ __('Download') }}</flux:button>
                <flux:menu>
                    @foreach (['csv', 'xlsx'] as $format)
                        <flux:menu.item wire:click="downloadTable('{{ $format }}')">{{ __(App\People\Download::FORMATS[$format]) }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
        @endif
    </div>

    <flux:error name="time" class="mb-4" />

    @if ($rows->total() === 0)
        <x-empty-state icon="calendar-days" :title="$earlier ? __('No earlier bookings') : __('No bookings from today on')">
            @unless ($teacher)
                {{ __('You see the bookings for your own times.') }}
            @endunless
        </x-empty-state>
    @else
        <x-table :aria-label="__('Bookings')">
            <x-slot:head>
                <th scope="col">{{ __('Time') }}</th>
                <th scope="col">{{ __('Student') }}</th>
                @if ($teacher)
                    <th scope="col">{{ __('With') }}</th>
                @endif
                <th scope="col">{{ __('Note') }}</th>
                <th scope="col">{{ __('Was here') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($rows as $booking)
                <tr wire:key="booking-{{ $booking->id }}">
                    <td class="whitespace-nowrap"><x-datetime :value="$booking->slot->starts_at" /><br><span class="text-muted">{{ trans_choice(':count minute|:count minutes', $booking->slot->minutes) }}</span></td>
                    <th scope="row"><span class="flex items-center gap-2"><x-avatar :user="$booking->user" /> {{ $booking->user->name }}</span></th>
                    @if ($teacher)
                        <td>{{ $booking->slot->host->name }}</td>
                    @endif
                    <td class="min-w-40 wrap-anywhere">{{ $booking->note ?? '-' }}</td>
                    <td>
                        @if ($booking->slot->starts_at->isFuture())
                            <span class="text-muted">{{ __('Not yet') }}</span>
                        @else
                            <flux:select size="sm" class="w-36" wire:key="mark-{{ $booking->id }}-{{ var_export($booking->attended, true) }}" x-on:change="$wire.mark({{ $booking->id }}, $event.target.value)" :aria-label="__('Was :name here?', ['name' => $booking->user->name])">
                                <option value="" @selected($booking->attended === null)>{{ __('Not noted') }}</option>
                                <option value="1" @selected($booking->attended === true)>{{ __('Was here') }}</option>
                                <option value="0" @selected($booking->attended === false)>{{ __('Did not come') }}</option>
                            </flux:select>
                        @endif
                    </td>
                    <td>
                        @if ($booking->slot->starts_at->isFuture())
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="remove({{ $booking->id }})" wire:confirm="{{ __('Remove this booking? The student gets a message.') }}" :aria-label="__('Remove the booking of :name', ['name' => $booking->user->name])" />
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$rows" class="mt-4" />
    @endif
</div>
