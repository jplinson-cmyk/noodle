{{-- The rows of SubmissionList. All data comes from submission-list.blade.php. --}}
<x-table :aria-label="__('Submissions')">
    <x-slot:head>
        <th scope="col" class="w-10">
            <input type="checkbox" class="size-4" aria-label="{{ __('Select everyone on this page') }}" wire:key="page-{{ $page->currentPage() }}-{{ $page->count() }}" x-bind:checked="$wire.selected.length >= {{ $page->count() }}" x-on:change="$wire.selectPage($event.target.checked)">
        </th>
        <th scope="col" class="sticky start-0 z-10" aria-sort="{{ $ariaSort('name') }}">@include('livewire.reports.sort-button', ['column' => 'name', 'label' => $hidden ? __('Participant') : __('Student')])</th>
        @if ($withGroups)
            <th scope="col">{{ __('Group') }}</th>
        @endif
        <th scope="col" aria-sort="{{ $ariaSort('status') }}">@include('livewire.reports.sort-button', ['column' => 'status', 'label' => __('Status')])</th>
        <th scope="col" aria-sort="{{ $ariaSort('grade') }}">@include('livewire.reports.sort-button', ['column' => 'grade', 'label' => __('Grade')])</th>
        <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
        @if ($canWork)
            <th scope="col" aria-sort="{{ $ariaSort('received') }}">@include('livewire.reports.sort-button', ['column' => 'received', 'label' => __('Received')])</th>
            <th scope="col" aria-sort="{{ $ariaSort('modified') }}">@include('livewire.reports.sort-button', ['column' => 'modified', 'label' => __('Last modified (submission)')])</th>
        @endif
        @if ($assignment->accepts_text)
            <th scope="col">{{ __('Online text') }}</th>
        @endif
        @if ($assignment->accepts_files)
            <th scope="col">{{ __('Files') }}</th>
        @endif
        @if ($canWork)
            <th scope="col">{{ __('Comments') }}</th>
        @endif
        @if ($states)
            <th scope="col">{{ __('Marking state') }}</th>
        @endif
        @if ($assignment->allocation)
            <th scope="col">{{ __('Marker') }}</th>
        @endif
        <th scope="col">{{ __('Last modified (grade)') }}</th>
        @if ($assignment->feedback_files)
            <th scope="col">{{ __('Feedback files') }}</th>
        @endif
        @if ($assignment->feedback_comments)
            <th scope="col">{{ __('Feedback comments') }}</th>
        @endif
        @if ($this->item->takesPoints())
            <th scope="col">{{ __('Final grade') }}</th>
        @endif
    </x-slot:head>

    @foreach ($page as $row)
        @php
            $work = $row->sent ? $works->get($row->sent->id) : null;
            $own = $row->student->is(auth()->user());
            $frozen = $own || $row->isFrozen($this->item, $teaches);
        @endphp

        <tr wire:key="student-{{ $row->key }}">
            <td><input type="checkbox" class="size-4" wire:model.live="selected" value="{{ $row->key }}" aria-label="{{ __('Select :name', ['name' => $row->name]) }}" @disabled($own)></td>
            <th scope="row" class="sticky start-0 z-10 bg-surface">
                <span class="flex items-center gap-3">
                    @unless ($hidden || ! $pictures)
                        <x-avatar :user="$row->student" />
                    @endunless
                    {{ $row->name }}
                </span>
            </th>
            @if ($withGroups)
                <td>{{ $row->group?->name ?? '–' }}</td>
            @endif
            <td>
                <span class="flex flex-wrap gap-1">@include('livewire.assignments.status')</span>
                @if ($row->current?->extended_until && ! $hidden)
                    <span class="mt-1 block text-sm text-muted">{{ __('Extension until') }} <x-datetime :value="$row->current->extended_until" /></span>
                @endif
            </td>
            <td class="whitespace-nowrap tabular-nums">
                @if ($typing && ! $frozen && $this->item->type === 'scale')
                    <select wire:model="marks.{{ $row->key }}.points" class="rounded-lg border border-line-strong bg-surface px-2 py-1 text-ink" aria-label="{{ __('Grade for :name', ['name' => $row->name]) }}">
                        <option value="">{{ __('No grade') }}</option>
                        @foreach ($this->item->scale->words as $word)
                            <option value="{{ $loop->iteration }}">{{ $word }}</option>
                        @endforeach
                    </select>
                @elseif ($typing && ! $frozen && $this->item->type === 'value')
                    <span class="flex items-center gap-1 whitespace-nowrap">
                        <input type="text" inputmode="decimal" wire:model="marks.{{ $row->key }}.points" class="w-20 rounded-lg border border-line-strong bg-surface px-2 py-1 text-ink" aria-label="{{ __('Grade for :name', ['name' => $row->name]) }}" @error("marks.{$row->key}.points") aria-invalid="true" aria-describedby="mark-error-{{ $row->key }}" @enderror>
                        / {{ (float) $this->item->max_points }}
                    </span>
                @elseif ($this->item->takesPoints() && $row->points() !== null)
                    {{ $this->item->type === 'value' ? $row->points().' / '.(float) $this->item->max_points : \App\Grades\Scales::format($this->item, $row->points()) }}
                @else
                    –
                @endif
                @error("marks.{$row->key}.points")
                    <p id="mark-error-{{ $row->key }}" role="alert" class="mt-1 text-sm font-medium text-danger">{{ $message }}</p>
                @enderror
            </td>
            <td>
                @unless ($own)
                    <div class="flex items-center justify-end gap-1">
                        <flux:button size="sm" :href="$row->sent ? route('assignments.mark', $row->sent) : route('assignments.grader', [$activity, $row->key])" :aria-label="__('Grade :name', ['name' => $row->name])">{{ __('Grade') }}</flux:button>
                        <flux:dropdown align="end">
                            <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('More actions for :name', ['name' => $row->name])" />
                            <flux:menu>
                                @if (! $hidden && ($row->dates->due || $row->dates->closes))
                                    <flux:menu.item wire:click="editExtension('{{ $row->key }}')">{{ __('Grant extension') }}</flux:menu.item>
                                @endif
                                @if ($row->current?->locked)
                                    <flux:menu.item wire:click="change('{{ $row->key }}', 'unlock')">{{ __('Allow changes to the submission') }}</flux:menu.item>
                                @else
                                    <flux:menu.item wire:click="change('{{ $row->key }}', 'lock')">{{ __('Prevent changes to the submission') }}</flux:menu.item>
                                @endif
                                @if ($row->sent && ! $row->isReopened())
                                    <flux:menu.item wire:click="change('{{ $row->key }}', 'draft')" wire:confirm="{{ __('Turn this submission back into a draft? You cannot open it until the student submits again.') }}">{{ __('Revert to draft') }}</flux:menu.item>
                                @endif
                            </flux:menu>
                        </flux:dropdown>
                    </div>
                @endunless
            </td>
            @if ($canWork)
                <td class="min-w-32"><x-datetime :value="$row->sent?->submitted_at" /></td>
                <td class="min-w-32"><x-datetime :value="$row->sent?->modified_at" /></td>
            @endif
            @if ($assignment->accepts_text)
                <td class="min-w-44 max-w-64">{{ filled($work?->body) ? $plain($work->body, 80) : '–' }}</td>
            @endif
            @if ($assignment->accepts_files)
                <td class="max-w-64">
                    @forelse ($work?->files->where('collection', 'work') ?? [] as $file)
                        <a href="{{ route('files.show', $file) }}" target="_blank" class="block truncate text-accent-content hover:underline">{{ $file->name }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                    @empty
                        –
                    @endforelse
                </td>
            @endif
            @if ($canWork)
                <td class="tabular-nums">{{ $work->comments_count ?? 0 }}</td>
            @endif
            @if ($states)
                <td class="whitespace-nowrap">{{ $row->state()->label() }}</td>
            @endif
            @if ($assignment->allocation)
                <td>{{ $markers->get($row->current?->marker_id)?->name ?? '–' }}</td>
            @endif
            <td><x-datetime :value="$row->markedAt()" /></td>
            @if ($assignment->feedback_files)
                <td class="max-w-64">
                    @forelse ($feedbackFiles->get($row->work()?->id) ?? [] as $file)
                        <a href="{{ route('files.show', $file) }}" target="_blank" class="block truncate text-accent-content hover:underline">{{ $file->name }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                    @empty
                        –
                    @endforelse
                </td>
            @endif
            @if ($assignment->feedback_comments)
                <td class="min-w-56">
                    @if ($typing && ! $frozen)
                        <textarea rows="2" wire:model="marks.{{ $row->key }}.feedback" class="w-full rounded-lg border border-line-strong bg-surface px-2 py-1 text-ink" aria-label="{{ __('Feedback for :name', ['name' => $row->name]) }}"></textarea>
                    @else
                        {{ $row->feedback() === '' ? '–' : $plain($row->feedback(), 100) }}
                    @endif
                </td>
            @endif
            @if ($this->item->takesPoints())
                {{-- What the gradebook has: empty while a mark is held back, and different after an override. --}}
                <td class="whitespace-nowrap tabular-nums">{{ $row->grade?->points === null ? '–' : \App\Grades\Scales::format($this->item, (float) $row->grade->points) }}</td>
            @endif
        </tr>
    @endforeach
</x-table>
