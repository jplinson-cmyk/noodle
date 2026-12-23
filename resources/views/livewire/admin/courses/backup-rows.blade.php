{{-- Rows of backups. withCourse adds the course column. Buttons call delete($id) on the page. --}}
@foreach ($backups as $backup)
    <tr wire:key="backup-{{ $backup->id }}">
        @if ($withCourse ?? false)
            <th scope="row" class="min-w-40 font-normal wrap-anywhere">
                {{ $backup->course->title }} @if ($backup->course->trashed())<x-badge tone="danger">{{ __('Deleted') }}</x-badge>@endif
            </th>
        @endif
        <td class="whitespace-nowrap"><x-datetime :value="$backup->created_at" /></td>
        <td>{{ $backup->creator?->name ?? __('Automatic') }}</td>
        <td>{{ match (true) { ! $backup->hasPeople() => __('Course only'), $backup->hasGrades() => __('Course and people'), default => __('Course and people, without grades') } }}</td>
        <td class="whitespace-nowrap">
            @switch ($backup->status)
                @case('done') {{ $backup->sizeLabel() }} @break
                @case('failed') <x-badge tone="danger">{{ __('Failed') }}</x-badge> <span class="block text-sm whitespace-normal">{{ $backup->error }}</span> @break
                @case('queued') <x-badge>{{ __('Waiting') }}</x-badge> @break
                @default <x-badge tone="info">{{ __('Being made') }}</x-badge>
            @endswitch
        </td>
        <td>
            <div class="flex gap-1">
                @if ($backup->status === 'done')
                    <flux:button size="sm" icon="arrow-down-tray" :href="route('backups.download', $backup)">{{ __('Download') }}</flux:button>
                    @can('create', App\Models\Course::class)
                        <flux:button size="sm" icon="arrow-uturn-left" :href="route('admin.restore', ['backup' => $backup->id])" wire:navigate>{{ __('Restore') }}</flux:button>
                    @endcan
                @endif
                @if (! in_array($backup->status, App\Models\Backup::UNFINISHED, true) || $backup->created_at->lt(now()->subHour()))
                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $backup->id }})" wire:confirm="{{ __('Delete this backup? The file cannot be brought back.') }}" :aria-label="__('Delete this backup')" />
                @endif
            </div>
        </td>
    </tr>
@endforeach
