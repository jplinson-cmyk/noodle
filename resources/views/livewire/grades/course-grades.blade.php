@use('App\Grades\GradeBook')
@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')

    <div class="flex flex-wrap items-center justify-between gap-3">
        @include('livewire.grades.partials.menu')
        @if ($canManage)
            <div class="flex flex-wrap gap-2">
                <flux:button :href="route('grades.setup', $course)" wire:navigate>{{ __('Gradebook setup') }}</flux:button>
                <flux:button variant="primary" icon="plus" wire:click="newItem">{{ __('Add grade item') }}</flux:button>
            </div>
        @endif
    </div>

    <div role="search" class="flex flex-wrap items-end gap-3">
        <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Search students')" icon="magnifying-glass" class="max-w-xs" />
        @include('livewire.grades.partials.group')
        <details wire:ignore.self class="max-w-full py-2">
            <summary class="cursor-pointer rounded-sm text-accent-content">{{ $first.$last === '' ? __('Filter by first letter') : __('Filter by first letter: on') }}</summary>
            <div class="mt-2 space-y-2">
                <x-initials-bar :label="__('First name')" wire:model.live="first" />
                <x-initials-bar :label="__('Last name')" wire:model.live="last" />
            </div>
        </details>
    </div>

    @error('points')
        <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
    @enderror

    @if ($items->isEmpty())
        <x-empty-state icon="chart-bar" :title="__('Nothing to grade yet')">
            {{ __('Assignments and quizzes appear here when you add them to the course. Add a grade item for work done elsewhere, such as a paper exam.') }}
        </x-empty-state>
    @elseif ($students->isEmpty())
        <x-empty-state icon="users" :title="$search.$first.$last.$group === '' ? __('No students yet') : __('Nobody matches')">
            {{ $search.$first.$last.$group === '' ? __('Marks appear here once students join the course.') : __('Change the search or the filter to see more people.') }}
        </x-empty-state>
    @endif

    @if ($items->isNotEmpty())
        <div class="space-y-1 text-sm text-muted">
            @if ($editing)
                <p>{{ __('Marks save as you leave a cell. Enter or the down arrow moves down, Shift+Enter or the up arrow moves up, and Escape undoes what you typed.') }}</p>
            @else
                <p>{{ __('Turn Edit mode on in the top bar to type marks here.') }}</p>
            @endif
            <p>{{ __('Totals here use every item, released or not. Students only see items you have released.') }}</p>
        </div>

        @if ($folded)
            <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm text-muted">{{ __('Collapsed columns:') }}</span>
                @foreach ($folded as $key => $node)
                    @php($name = $node instanceof App\Models\GradeItem || $node->is($tree->root) ? $node->displayTitle() : __(':category total', ['category' => $node->name]))
                    <flux:button wire:key="folded-{{ $key }}" size="sm" icon="plus" wire:click="collapse('{{ $key }}', false)" :aria-label="__('Show the column :name', ['name' => $name])">{{ $name }}</flux:button>
                @endforeach
            </div>
        @endif

        <p role="status" class="min-h-5 text-sm font-medium text-ink">{{ $status }}</p>

        <x-table
            :aria-label="__('Marks for :course', ['course' => $course->title])"
            x-data="{
                keys(event) {
                    const input = event.target.closest('input[data-mark]');
                    if (! input) return;

                    if (event.key === 'Escape' && input.value !== input.defaultValue) {
                        input.value = input.defaultValue;
                        input.dispatchEvent(new Event('change', { bubbles: true }));
                        return;
                    }

                    const step = { Enter: event.shiftKey ? -1 : 1, ArrowDown: 1, ArrowUp: -1 }[event.key];
                    if (! step) return;

                    event.preventDefault();
                    const column = [...this.$root.querySelectorAll(`[data-mark='${input.dataset.mark}']`)];
                    const next = column[column.indexOf(input) + step] ?? input;
                    input.blur();
                    next.focus();
                },
                showSaved() {
                    this.$root.querySelectorAll('input[data-mark]:not([aria-invalid])').forEach((input) => {
                        if (input !== document.activeElement) input.value = input.defaultValue;
                    });
                },
            }"
            x-on:keydown="keys($event)"
            x-on:focusin="$event.target.matches('input[data-mark]') && $event.target.select()"
            x-on:marks-changed.window="setTimeout(() => showSaved())"
        >
            <x-slot:head>
                @foreach ($headings as $level => $line)
                    <tr wire:key="heading-{{ $level }}">
                        @if ($loop->first)
                            <td rowspan="{{ count($headings) }}" class="sticky start-0 z-10 bg-surface"></td>
                        @endif
                        @foreach ($line as $cell)
                            @if ($cell['category'])
                                @php($inside = $items->whereIn('id', collect($tree->rows($cell['category']))->where('kind', 'item')->pluck('node.id')))
                                <th scope="colgroup" colspan="{{ $cell['span'] }}" class="border-s border-line">
                                    <span class="flex items-center gap-2">
                                        {{ $cell['category']->name }}
                                        @if ($editing && $canManage && $inside->isNotEmpty())
                                            @php($hidden = $inside->every(fn ($item) => ! $item->is_visible))
                                            @php($locked = $inside->every(fn ($item) => $item->isLocked()))
                                            <flux:dropdown align="end">
                                                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :item', ['item' => $cell['category']->name])" />
                                                <flux:menu>
                                                    <flux:menu.item :icon="$hidden ? 'eye' : 'eye-slash'" wire:click="setCategoryHidden({{ $cell['category']->id }}, {{ $hidden ? 'false' : 'true' }})">{{ $hidden ? __('Release marks') : __('Hide marks from students') }}</flux:menu.item>
                                                    <flux:menu.item :icon="$locked ? 'lock-open' : 'lock-closed'" wire:click="setCategoryLocked({{ $cell['category']->id }}, {{ $locked ? 'false' : 'true' }})">{{ $locked ? __('Unlock grades') : __('Lock grades') }}</flux:menu.item>
                                                </flux:menu>
                                            </flux:dropdown>
                                        @endif
                                    </span>
                                </th>
                            @else
                                <td colspan="{{ $cell['span'] }}" class="border-s border-line"></td>
                            @endif
                        @endforeach
                    </tr>
                @endforeach
                <tr>
                    <th scope="col" class="sticky start-0 z-10 align-top!" @if (! ctype_digit($sort)) aria-sort="{{ $descending ? 'descending' : 'ascending' }}" @endif>
                        @foreach (['name' => __('First name'), 'last' => __('Last name')] as $key => $label)
                            @unless ($loop->first)<span aria-hidden="true">/</span>@endunless
                            <button type="button" wire:click="sortBy('{{ $key }}')" aria-label="{{ __('Sort by :column', ['column' => $label]) }}" class="inline-flex items-center gap-1 rounded-sm text-accent-content">
                                {{ $label }}
                                @if ($sort === $key)<flux:icon :name="$descending ? 'chevron-down' : 'chevron-up'" variant="micro" aria-hidden="true" />@endif
                            </button>
                        @endforeach
                    </th>
                    @foreach ($columns as $key => ['kind' => $kind, 'node' => $node])
                        @if ($kind === 'total')
                            <th scope="col" wire:key="head-total-{{ $node->id ?? 0 }}" class="min-w-32 border-s border-line align-top! whitespace-normal!">
                                @php($name = $node->is($tree->root) ? __('Course total') : __(':category total', ['category' => $node->name]))
                                <div class="flex items-start justify-between gap-2">
                                    {{ $name }}
                                    <flux:dropdown align="end">
                                        <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :item', ['item' => $name])" />
                                        <flux:menu>
                                            <flux:menu.item icon="minus" wire:click="collapse('{{ $key }}', true)">{{ __('Hide this total') }}</flux:menu.item>
                                        </flux:menu>
                                    </flux:dropdown>
                                </div>
                            </th>
                        @else
                            <th scope="col" wire:key="head-{{ $node->id }}" class="min-w-44 border-s border-line align-top! whitespace-normal!" @if ($sort === (string) $node->id) aria-sort="{{ $descending ? 'descending' : 'ascending' }}" @endif>
                                <div class="flex items-start justify-between gap-2">
                                    <div class="min-w-0">
                                        @if ($node->activity_id)
                                            <a href="{{ route('activities.show', $node->activity_id) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $node->displayTitle() }}</a>
                                        @else
                                            {{ $node->displayTitle() }}
                                        @endif
                                        <span class="mt-1 block text-xs font-normal text-muted">
                                            @if ($node->takesPoints())
                                                {{ (float) $node->min_points === 0.0 ? __('Out of :max', ['max' => (float) $node->max_points]) : __('From :min to :max', ['min' => (float) $node->min_points, 'max' => (float) $node->max_points]) }}@if ($node->weight !== null && (float) $node->weight == 0), {{ __('not counted') }}@endif
                                            @else
                                                {{ __('Feedback only') }}
                                            @endif
                                        </span>
                                        @unless ($node->is_visible)
                                            <x-badge tone="warning" class="mt-1">{{ __('Not released') }}</x-badge>
                                        @endunless
                                        @if ($node->isLocked())
                                            <x-badge class="mt-1">{{ __('Locked') }}</x-badge>
                                        @endif
                                    </div>

                                    <flux:dropdown align="end">
                                        <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :item', ['item' => $node->displayTitle()])" />
                                        <flux:menu>
                                            <flux:menu.item icon="arrows-up-down" wire:click="sortBy('{{ $node->id }}')">{{ __('Sort by this grade') }}</flux:menu.item>
                                            <flux:menu.item icon="minus" wire:click="collapse('{{ $key }}', true)">{{ __('Collapse') }}</flux:menu.item>
                                            <flux:menu.item icon="table-cells" :href="route('grades.single', [$course, 'item' => $node->id])" wire:navigate>{{ __('Single view for this item') }}</flux:menu.item>
                                            @can('update', $node)
                                                <flux:menu.item icon="pencil-square" wire:click="editItem({{ $node->id }})">{{ __('Edit grade item') }}</flux:menu.item>
                                                @if ($node->activity_id)
                                                    <flux:menu.item icon="cog-6-tooth" :href="route('activities.edit', $node->activity_id)" wire:navigate>{{ __('Edit settings') }}</flux:menu.item>
                                                @endif
                                                @if ($node->is_visible)
                                                    <flux:menu.item icon="eye-slash" wire:click="setReleased({{ $node->id }}, false)">{{ __('Hide marks from students') }}</flux:menu.item>
                                                @else
                                                    <flux:menu.item icon="eye" wire:click="setReleased({{ $node->id }}, true)" wire:confirm="{{ __('Release the marks for :item? Students with a mark are told.', ['item' => $node->displayTitle()]) }}">{{ __('Release marks') }}</flux:menu.item>
                                                @endif
                                                <flux:menu.item :icon="$node->isLocked() ? 'lock-open' : 'lock-closed'" wire:click="setLocked({{ $node->id }}, {{ $node->isLocked() ? 'false' : 'true' }})">{{ $node->isLocked() ? __('Unlock grades') : __('Lock grades') }}</flux:menu.item>
                                            @endcan
                                            @if ($node->type === 'value' && ! $node->isLocked())
                                                <flux:menu.item icon="minus-circle" wire:click="fillZeros({{ $node->id }})" wire:confirm="{{ __('Give 0 to every student without a mark for :item? This includes students whose work is still waiting to be marked. Nobody is told, and a later mark replaces the 0.', ['item' => $node->displayTitle()]) }}">{{ __('Give 0 to everyone without a mark') }}</flux:menu.item>
                                            @endif
                                            @if (! $node->activity_id && $canManage)
                                                <flux:menu.item icon="trash" variant="danger" wire:click="deleteItem({{ $node->id }})" wire:confirm="{{ __('Delete :item? Its marks leave the gradebook and every total.', ['item' => $node->displayTitle()]) }}">{{ __('Delete grade item') }}</flux:menu.item>
                                            @endif
                                        </flux:menu>
                                    </flux:dropdown>
                                </div>
                            </th>
                        @endif
                    @endforeach
                </tr>
            </x-slot:head>

            @foreach ($students as $student)
                @php($own = $grades->get($student->id, collect()))
                @php($totals = $tree->totals($own))

                <tr wire:key="student-{{ $student->id }}">
                    <th scope="row" class="sticky start-0 z-10 max-w-40 min-w-32 bg-surface align-top! wrap-anywhere sm:max-w-64">
                        <span class="flex items-center gap-2">
                            <x-avatar :user="$student" :size="28" class="max-sm:hidden" />
                            <a href="{{ route('grades.user', [$course, 'student' => $student->id]) }}" wire:navigate class="min-w-0 rounded-sm text-accent-content hover:underline">{{ $student->name }}</a>
                        </span>
                        <span class="block text-xs font-normal text-muted">{{ $student->email }}</span>
                    </th>

                    @foreach ($columns as ['kind' => $kind, 'node' => $node])
                        @if ($kind === 'total')
                            <td wire:key="total-{{ $node->id ?? 0 }}-{{ $student->id }}" class="border-s border-line align-top! whitespace-nowrap tabular-nums">
                                @if ($node->is($tree->root))
                                    <span class="font-bold">{{ Scales::total($course, $node, $totals['categories'][0] ?? null) }}</span>
                                    <span class="block text-xs text-muted">{{ GradeBook::percent($totals['percent']) }}, {{ __(':share marked', ['share' => GradeBook::percent($totals['marked_share'])]) }}</span>
                                @else
                                    <span class="font-medium">{{ Scales::total($course, $node, $totals['categories'][$node->id] ?? null) }}</span>
                                @endif
                            </td>
                        @else
                            @php($grade = $own->get($node->id))
                            @php($cell = $node->id.'-'.$student->id)
                            @php($error = $cellErrors[$cell] ?? null)
                            @php($locked = $node->isLocked() || $grade?->locked)

                            <td wire:key="cell-{{ $cell }}" class="border-s border-line align-top! {{ $grade?->overridden ? 'bg-warning-soft' : '' }}">
                                @if ($editing && $node->takesPoints() && ! $locked && ! $student->is(auth()->user()))
                                    @if ($node->type === 'scale')
                                        <select data-mark="{{ $node->id }}" wire:change="saveMark({{ $node->id }}, {{ $student->id }}, $event.target.value)" aria-label="{{ __(':item, :student', ['item' => $node->displayTitle(), 'student' => $student->name]) }}" class="block w-36 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink">
                                            <option value="">–</option>
                                            @foreach ($node->scale->words as $index => $word)
                                                <option value="{{ $index + 1 }}" @selected($grade?->points !== null && (int) $grade->points === $index + 1)>{{ $word }}</option>
                                            @endforeach
                                        </select>
                                    @else
                                        <input
                                            type="text"
                                            inputmode="decimal"
                                            autocomplete="off"
                                            data-mark="{{ $node->id }}"
                                            value="{{ $grade?->points === null ? '' : (float) $grade->points }}"
                                            wire:change="saveMark({{ $node->id }}, {{ $student->id }}, $event.target.value)"
                                            aria-label="{{ __(':item, :student', ['item' => $node->displayTitle(), 'student' => $student->name]) }}"
                                            @if ($error) aria-invalid="true" aria-describedby="error-{{ $cell }}" @endif
                                            class="block w-24 rounded-md border bg-surface px-2.5 py-1.5 tabular-nums text-ink {{ $error ? 'border-danger' : 'border-line-strong' }}"
                                        />
                                    @endif
                                @else
                                    <span class="tabular-nums {{ $grade?->is_hidden || ! $node->is_visible ? 'text-muted italic' : '' }} {{ $grade?->excluded ? 'line-through' : '' }}">{{ $node->takesPoints() ? Scales::format($node, $grade?->points === null ? null : (float) $grade->points) : '–' }}</span>
                                @endif
                                @if ($error)
                                    <p id="error-{{ $cell }}" role="alert" class="mt-1 max-w-44 text-xs text-danger">{{ $error }}</p>
                                @endif

                                @if ($grade && ($locked || $grade->overridden || $grade->is_hidden || $grade->excluded))
                                    <span class="block text-xs text-muted">{{ implode(', ', array_filter([
                                        $grade->overridden ? __('Overridden') : null,
                                        $grade->is_hidden ? __('Hidden') : null,
                                        $locked ? __('Locked') : null,
                                        $grade->excluded ? __('Excluded') : null,
                                    ])) }}</span>
                                @endif

                                @if ($student->is(auth()->user()))
                                    <span class="block text-xs text-muted">{{ __('You cannot mark yourself') }}</span>
                                @elseif ($editing)
                                    <button type="button" wire:click="openMark({{ $node->id }}, {{ $student->id }})" class="relative mt-1 rounded-sm py-0.5 text-start text-xs text-accent-content hover:underline">
                                        @if ($grade?->points === null)
                                            {{ __('Details') }}
                                        @elseif ($grade->marker)
                                            {{ __('By :name', ['name' => $grade->marker->name]) }}
                                        @else
                                            {{ __('Automatic') }}
                                        @endif
                                        <span class="sr-only">{{ __('Open details: :item, :student', ['item' => $node->displayTitle(), 'student' => $student->name]) }}</span>
                                    </button>
                                @elseif ($grade?->feedback)
                                    <flux:icon.chat-bubble-left-ellipsis variant="micro" class="inline text-muted" :aria-label="__('Has feedback')" />
                                @endif
                            </td>
                        @endif
                    @endforeach
                </tr>
            @endforeach

            @if ($students->isNotEmpty())
                <tr wire:key="averages" class="border-t border-line font-bold">
                    <th scope="row" class="sticky start-0 z-10 bg-surface font-bold!">{{ __('Overall average') }}</th>
                    @foreach ($columns as ['kind' => $kind, 'node' => $node])
                        @php($average = $kind === 'item' ? $averages->get($node->id) : null)
                        <td class="border-s border-line tabular-nums">
                            @if ($average)
                                {{ $node->type === 'scale' ? number_format((float) $average->average, 2) : Scales::format($node, (float) $average->average) }}
                                <span class="sr-only">{{ __('from') }}</span> <span class="text-xs font-normal text-muted">({{ $average->marks }})</span>
                            @elseif ($kind === 'total' && ($average = $totalAverages[$node->is($tree->root) ? 0 : $node->id] ?? null))
                                {{ Scales::total($course, $node, $average) }}
                                <span class="sr-only">{{ __('from') }}</span> <span class="text-xs font-normal text-muted">({{ $average['marks'] }})</span>
                                @if ($node->is($tree->root))
                                    <span class="block text-xs font-normal text-muted">{{ GradeBook::percent($average['percent']) }}</span>
                                @endif
                            @endif
                        </td>
                    @endforeach
                </tr>
            @endif
        </x-table>

        <div class="flex flex-wrap items-end justify-between gap-3">
            <flux:select wire:model.live="perPage" :label="__('Students on a page')" class="max-w-32">
                @foreach ([10, 25, 50, 100] as $number)
                    <option value="{{ $number }}">{{ $number }}</option>
                @endforeach
            </flux:select>
            <div class="grow"><flux:pagination :paginator="$students" /></div>
        </div>
    @endif

    <flux:modal name="mark-details" class="w-full max-w-xl">
        @if ($markItem && $markStudent)
            @php($grade = $grades->get($markStudent->id)?->get($markItem->id))
            @php($closed = $markItem->isLocked())

            <form wire:submit="saveDetails" class="space-y-6">
                <div>
                    <flux:heading level="2" size="lg">{{ $markItem->displayTitle() }}</flux:heading>
                    <p class="mt-1 text-sm text-muted">{{ $markStudent->name }}</p>
                    @if ($grade?->points !== null)
                        <p class="mt-1 text-sm text-muted">
                            {{ $grade->marker ? __('Mark set by :name', ['name' => $grade->marker->name]) : __('Mark set automatically') }},
                            <x-datetime :value="$grade->updated_at" />
                        </p>
                    @endif
                </div>

                @if ($closed)
                    <x-alert tone="warning">{{ __('This item is locked. Unlock it in the column menu to change its grades.') }}</x-alert>
                @elseif ($grade?->overridden)
                    <x-alert tone="warning">{{ __('This grade was typed here, so the activity cannot change it.') }}</x-alert>
                @endif

                @if ($markItem->type === 'scale')
                    <flux:select wire:model="points" :label="__('Grade')" :disabled="$closed">
                        <option value="">{{ __('No grade') }}</option>
                        @foreach ($markItem->scale->words as $index => $word)
                            <option value="{{ $index + 1 }}">{{ $word }}</option>
                        @endforeach
                    </flux:select>
                @elseif ($markItem->takesPoints())
                    <flux:input wire:model="points" inputmode="decimal" autocomplete="off" :disabled="$closed" :label="(float) $markItem->min_points === 0.0 ? __('Mark out of :max', ['max' => (float) $markItem->max_points]) : __('Mark from :min to :max', ['min' => (float) $markItem->min_points, 'max' => (float) $markItem->max_points])" :description="__('Leave empty for no mark.')" />
                @endif
                <x-markdown-editor wire:model="feedback" rows="5" :label="__('Feedback')" />

                <fieldset class="space-y-3">
                    <legend class="mb-2 font-medium">{{ __('Options') }}</legend>
                    <flux:checkbox wire:model="excluded" :label="__('Excluded: leave this grade out of the totals')" />
                    <flux:checkbox wire:model.live="hide_grade" :label="__('Hidden: this student cannot see it')" />
                    @if ($hide_grade)
                        <x-datetime-input wire:model="hide_until" :label="__('Hidden until')" :description="__('Optional. Leave empty to keep it hidden.')" />
                    @endif
                    <flux:checkbox wire:model="lock_grade" :label="__('Locked: nobody can change it')" />
                </fieldset>

                <div class="flex flex-wrap justify-end gap-2">
                    @if (GradeBook::isQuiz($markItem) && $grade?->graded_by)
                        <flux:button wire:click="useQuizScore">{{ __('Use quiz score') }}</flux:button>
                    @elseif ($grade?->overridden)
                        <flux:button wire:click="useActivityMark">{{ __('Clear the override') }}</flux:button>
                    @endif
                    <flux:button type="submit" variant="primary">{{ __('Save mark') }}</flux:button>
                </div>
            </form>
        @endif
    </flux:modal>

    @if ($canManage)
        @include('livewire.grades.partials.item-form')
    @endif
</div>
