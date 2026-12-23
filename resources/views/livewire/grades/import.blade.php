<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')

    @if ($result)
        <x-alert tone="success" role="status">
            {{ trans_choice('{0} No grade changed.|{1} 1 grade imported.|[2,*] :count grades imported.', $result['saved']) }}
            @if ($result['locked'])
                {{ trans_choice('{1} 1 locked grade was left as it is.|[2,*] :count locked grades were left as they are.', $result['locked']) }}
            @endif
            @if ($result['overridden'])
                {{ trans_choice('{1} 1 grade typed in the gradebook was kept.|[2,*] :count grades typed in the gradebook were kept.', $result['overridden']) }}
            @endif
        </x-alert>
    @endif

    @if (! $mapping)
        <form wire:submit="readFile" class="max-w-2xl space-y-4">
            <p class="text-muted">{{ __('Use a CSV file with one row for each student: a column with the email address, and one for each grade item. A file from the export page works as it is.') }}</p>
            <x-file-input wire:model="file" accept=".csv,.txt" :label="__('File')" :description="__('CSV or tab-separated text, up to 2 MB.')" />
            <flux:button type="submit" variant="primary">{{ __('Continue') }}</flux:button>
        </form>
    @else
        <form wire:submit="save" class="space-y-4">
            <h3 class="text-xl font-bold">{{ __('What does each column hold?') }}</h3>

            @error('file')
                <x-alert tone="danger" role="alert">
                    {{ __('Nothing was imported.') }}
                    <ul class="mt-1 list-disc ps-5">
                        @foreach ($errors->get('file') as $message)
                            <li>{{ $message }}</li>
                        @endforeach
                    </ul>
                </x-alert>
            @enderror

            <x-table :aria-label="__('Columns of the file, with the first rows')">
                <x-slot:head>
                    @foreach ($head as $index => $name)
                        <th scope="col" class="min-w-48">{{ $name === '' ? __('Column :number', ['number' => $index + 1]) : $name }}</th>
                    @endforeach
                </x-slot:head>
                <tr>
                    @foreach ($head as $index => $name)
                        <td>
                            <select wire:model="map.{{ $index }}" aria-label="{{ __('What :column holds', ['column' => $name ?: __('column :number', ['number' => $index + 1])]) }}" class="block w-full rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink">
                                <option value="">{{ __('Leave out') }}</option>
                                <option value="email">{{ __('Email address') }}</option>
                                <option value="new">{{ __('A new grade item') }}</option>
                                <optgroup label="{{ __('Grades') }}">
                                    @foreach ($targets as $target)
                                        @if ($target->takesPoints())
                                            <option value="item-{{ $target->id }}">{{ $target->displayTitle() }}</option>
                                        @endif
                                    @endforeach
                                </optgroup>
                                <optgroup label="{{ __('Feedback') }}">
                                    @foreach ($targets as $target)
                                        <option value="feedback-{{ $target->id }}">{{ __(':item feedback', ['item' => $target->displayTitle()]) }}</option>
                                    @endforeach
                                </optgroup>
                            </select>
                        </td>
                    @endforeach
                </tr>
                @foreach ($preview as $line => $row)
                    <tr wire:key="row-{{ $line }}">
                        @foreach ($head as $index => $name)
                            <td class="text-muted">{{ Str::limit($row[$index] ?? '', 60) }}</td>
                        @endforeach
                    </tr>
                @endforeach
            </x-table>
            <p class="text-sm text-muted">
                {{ trans_choice('{1} 1 student in the file.|[2,*] :count students in the file.', $count) }}
                {{ __('Empty cells change nothing. Imported grades replace what the activity gave.') }}
                {{ __('A new grade item takes the name of its column. A number in brackets, as in "Oral test (20)", is its maximum.') }}
            </p>
            <flux:checkbox wire:model="replace" :label="__('Also replace grades that were typed in the gradebook')" :description="__('When this is off, an overridden grade stays as it is.')" />

            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Import grades') }}</flux:button>
                <flux:button wire:click="startAgain">{{ __('Cancel') }}</flux:button>
            </div>
        </form>
    @endif
</div>
