@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')

    <div role="search" class="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <flux:select wire:model.live="student" :label="__('Student')">
            <option value="">{{ __('All students') }}</option>
            @foreach ($students as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="item" :label="__('Grade item')">
            <option value="">{{ __('All grade items') }}</option>
            @foreach ($items as $option)
                <option value="{{ $option->id }}">{{ $option->displayTitle() }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="grader" :label="__('Changed by')">
            <option value="">{{ __('Anybody') }}</option>
            <option value="none">{{ __('Automatic') }}</option>
            @foreach ($graders as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
        <flux:input type="date" wire:model.live="from" :label="__('From')" />
        <flux:input type="date" wire:model.live="to" :label="__('To')" />
        <div class="pb-2">
            <flux:checkbox wire:model.live="revised" :label="__('Revised grades only')" />
        </div>
    </div>

    @if ($events->isEmpty())
        <x-empty-state icon="clock" :title="__('No grade changes')">
            {{ __('Every change of a grade is listed here.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Grade history')">
            <x-slot:head>
                <th scope="col">{{ __('Date and time') }}</th>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Grade item') }}</th>
                <th scope="col">{{ __('Original grade') }}</th>
                <th scope="col">{{ __('Revised grade') }}</th>
                <th scope="col">{{ __('Changed by') }}</th>
                <th scope="col">{{ __('Source') }}</th>
                <th scope="col">{{ __('Other changes') }}</th>
            </x-slot:head>
            @foreach ($events as $event)
                @php($grade = $grades->get($event->subject_id))
                @php($gradeItem = $items->get($grade->grade_item_id))
                @php([$old, $new] = [$event->data['old'] ?? [], $event->data['new'] ?? []])
                @php($show = fn (array $values) => Scales::format($gradeItem, isset($values['points']) ? (float) $values['points'] : null))
                <tr wire:key="event-{{ $event->id }}">
                    <td class="whitespace-nowrap"><x-datetime :value="$event->created_at" /></td>
                    <td>{{ $students->get($grade->user_id)?->name }}</td>
                    <th scope="row">{{ $gradeItem->displayTitle() }}</th>
                    <td class="tabular-nums">{{ array_key_exists('points', $new) ? $show($old) : '' }}</td>
                    <td class="tabular-nums">{{ array_key_exists('points', $new) ? $show($new) : '' }}</td>
                    <td>{{ $event->user === null || $event->user_id === $grade->user_id ? __('Automatic') : $event->user->name }}</td>
                    <td>{{ match ($event->data['source'] ?? null) {
                        'gradebook' => __('Gradebook'),
                        'import' => __('Import'),
                        'bulk' => __('Filled in bulk'),
                        default => __('Activity'),
                    } }}</td>
                    {{-- Older events have the text of the feedback itself. --}}
                    <td>{{ implode(', ', array_filter([
                        isset($event->data['feedback_changed']) || ($old['feedback'] ?? null) !== ($new['feedback'] ?? null) ? __('Feedback changed') : null,
                        isset($new['excluded']) ? ($new['excluded'] ? __('Excluded') : __('Counted again')) : null,
                        isset($new['is_hidden']) ? ($new['is_hidden'] ? __('Hidden') : __('Shown')) : null,
                        isset($new['locked']) ? ($new['locked'] ? __('Locked') : __('Unlocked')) : null,
                    ])) }}</td>
                </tr>
            @endforeach
        </x-table>
        <flux:pagination :paginator="$events" />
    @endif
</div>
