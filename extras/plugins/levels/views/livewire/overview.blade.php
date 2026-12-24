<div class="space-y-4">
    <x-page-header :title="__('Points')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Points'), 'url' => null]]">
        {{ __('Points follow from what students have done. If you take back a completion or delete an activity, its points go too.') }}
        @can('update', $course)
            <x-slot:actions>
                <flux:button size="sm" icon="cog-6-tooth" :href="route('levels.settings', $course)" wire:navigate>{{ __('Points settings') }}</flux:button>
            </x-slot:actions>
        @endcan
    </x-page-header>

    <x-course-nav :course="$course" />

    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        @include('livewire.reports.group-menu')
        <flux:select wire:model.live="order" :label="__('Sort by')">
            <option value="name">{{ __('Name') }}</option>
            <option value="points">{{ __('Most points') }}</option>
        </flux:select>
    </div>

    @if ($students->isEmpty())
        <x-empty-state icon="users" :title="__('No students found')" />
    @else
        <x-table :aria-label="__('Level and points of each student')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Level') }}</th>
                <th scope="col">{{ __('Points') }}</th>
            </x-slot:head>
            @foreach ($students as $id => $points)
                <tr wire:key="student-{{ $id }}">
                    <th scope="row" class="wrap-anywhere">{{ $people[$id]->name }}</th>
                    <td class="tabular-nums">{{ $rules->standing($points)['level'] }}</td>
                    <td class="tabular-nums">{{ $points }}</td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$students" />

        <div class="flex flex-wrap gap-2">
            <flux:button size="sm" icon="arrow-down-tray" wire:click="download('csv')">{{ __('Download as CSV') }}</flux:button>
            <flux:button size="sm" icon="arrow-down-tray" wire:click="download('xlsx')">{{ __('Download as Excel') }}</flux:button>
        </div>
    @endif
</div>
