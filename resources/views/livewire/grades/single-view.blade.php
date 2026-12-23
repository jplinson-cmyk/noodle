@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')

    <div class="flex flex-wrap items-end gap-3">
        @include('livewire.grades.partials.group')
        <flux:select wire:model.live="item" :label="__('Grade item')" class="max-w-xs">
            <option value="">{{ __('Choose a grade item') }}</option>
            @foreach ($items as $option)
                <option value="{{ $option->id }}">{{ $option->displayTitle() }}</option>
            @endforeach
        </flux:select>
        <span class="py-2 text-muted">{{ __('or') }}</span>
        <flux:select wire:model.live="student" :label="__('Student')" class="max-w-xs">
            <option value="">{{ __('Choose a student') }}</option>
            @foreach ($students as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
    </div>

    @if ($lines === [])
        <x-empty-state icon="table-cells" :title="$chosen || $student !== '' ? __('Nothing to show') : __('Choose a grade item or a student')">
            {{ __('You can then change all their grades in one form.') }}
        </x-empty-state>
    @else
        <form wire:submit="save" class="space-y-4">
            <x-table :aria-label="$chosen ? __('Grades for :name', ['name' => $chosen->displayTitle()]) : __('Grades for :name', ['name' => $students->find((int) $student)?->name])">
                <x-slot:head>
                    <th scope="col">{{ $chosen ? __('Student') : __('Grade item') }}</th>
                    <th scope="col">{{ __('Range') }}</th>
                    <th scope="col">{{ __('Grade') }}</th>
                    <th scope="col">{{ __('Feedback') }}</th>
                    <th scope="col">{{ __('Overridden') }}</th>
                    <th scope="col">{{ __('Exclude') }}</th>
                    <th scope="col">{{ __('Hidden') }}</th>
                    <th scope="col">{{ __('Locked') }}</th>
                </x-slot:head>

                @foreach ($lines as $id => $line)
                    @php(['item' => $gradeItem, 'student' => $person, 'grade' => $grade] = $line)
                    @php($open = $can($line))
                    @php($editable = $open && ! $grade?->locked)
                    @php($name = $chosen ? $person->name : $gradeItem->displayTitle())

                    <tr wire:key="line-{{ $id }}" class="align-top">
                        <th scope="row" class="min-w-40">
                            {{ $name }}
                            @unless ($editable)
                                <span class="block text-xs text-muted">{{ $person->is(auth()->user()) ? __('You cannot mark yourself') : __('Locked') }}</span>
                            @endunless
                        </th>
                        <td class="whitespace-nowrap tabular-nums">
                            {{ match (true) {
                                $gradeItem->type === 'scale' => $gradeItem->scale->name,
                                $gradeItem->takesPoints() => (float) $gradeItem->min_points.'–'.(float) $gradeItem->max_points,
                                default => '–',
                            } }}
                        </td>
                        <td>
                            @if (! $gradeItem->takesPoints())
                                –
                            @elseif (! $editable)
                                <span class="tabular-nums">{{ Scales::format($gradeItem, $grade?->points === null ? null : (float) $grade->points) }}</span>
                            @elseif ($gradeItem->type === 'scale')
                                <select wire:model="rows.{{ $id }}.points" aria-label="{{ __('Grade: :name', ['name' => $name]) }}" class="block w-36 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink">
                                    <option value="">–</option>
                                    @foreach ($gradeItem->scale->words as $index => $word)
                                        <option value="{{ $index + 1 }}">{{ $word }}</option>
                                    @endforeach
                                </select>
                            @else
                                <input type="text" inputmode="decimal" autocomplete="off" wire:model="rows.{{ $id }}.points" aria-label="{{ __('Grade: :name', ['name' => $name]) }}" @error("rows.$id.points") aria-invalid="true" aria-describedby="error-{{ $id }}" @enderror class="block w-24 rounded-md border border-line-strong bg-surface px-2.5 py-1.5 tabular-nums text-ink" />
                            @endif
                            @error("rows.$id.points")
                                <p id="error-{{ $id }}" role="alert" class="mt-1 max-w-52 text-sm text-danger">{{ $message }}</p>
                            @enderror
                        </td>
                        <td class="min-w-56">
                            <textarea rows="1" wire:model="rows.{{ $id }}.feedback" aria-label="{{ __('Feedback: :name', ['name' => $name]) }}" @disabled(! $editable) class="block w-full rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-ink disabled:opacity-60"></textarea>
                            @error("rows.$id.feedback")<p role="alert" class="mt-1 text-sm text-danger">{{ $message }}</p>@enderror
                        </td>
                        <td>
                            @if ($grade?->overridden)
                                {{ __('Yes') }}
                                @if ($editable)
                                    <button type="button" wire:click="clearOverride({{ $id }})" class="rounded-sm text-sm text-accent-content hover:underline">{{ __('Clear') }}<span class="sr-only">: {{ $name }}</span></button>
                                @endif
                            @else
                                {{ __('No') }}
                            @endif
                        </td>
                        @foreach (['excluded' => __('Exclude: :name', ['name' => $name]), 'hidden' => __('Hidden: :name', ['name' => $name]), 'locked' => __('Locked: :name', ['name' => $name])] as $tick => $label)
                            <td><input type="checkbox" wire:model="rows.{{ $id }}.{{ $tick }}" aria-label="{{ $label }}" @disabled(! $open) class="size-4 accent-accent" /></td>
                        @endforeach
                    </tr>
                @endforeach
            </x-table>

            @if (! $chosen || $chosen->takesPoints())
                <fieldset class="flex flex-wrap items-end gap-3">
                    <legend class="mb-2 font-bold">{{ __('Bulk insert') }}</legend>
                    <flux:select wire:model="bulk" :label="__('Fill')" class="max-w-xs">
                        <option value="empty">{{ __('Empty grades') }}</option>
                        <option value="all">{{ __('All grades') }}</option>
                    </flux:select>
                    @if ($chosen?->type === 'scale')
                        <flux:select wire:model="bulk_points" :label="__('With')" class="max-w-xs">
                            <option value="">{{ __('Choose') }}</option>
                            @foreach ($chosen->scale->words as $index => $word)
                                <option value="{{ $index + 1 }}">{{ $word }}</option>
                            @endforeach
                        </flux:select>
                    @else
                        <flux:input wire:model="bulk_points" inputmode="decimal" autocomplete="off" :label="__('With')" class="max-w-32" />
                    @endif
                    <flux:button wire:click="insert" wire:confirm="{{ __('Fill these grades now? Everyone in the list is included.') }}">{{ __('Insert') }}</flux:button>
                </fieldset>
            @endif

            <x-sticky-footer>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </x-sticky-footer>
        </form>
    @endif
</div>
