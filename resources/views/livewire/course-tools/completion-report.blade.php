<div>
    <x-page-header :title="__('Course completion report')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Course completion report'), 'url' => null]]">
        <x-slot:actions>
            <flux:button size="sm" icon="arrow-down-tray" :href="route('courses.completion.export', $course)">{{ __('Download as CSV') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <x-course-nav :course="$course" />

    <div role="search" class="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Search')" :placeholder="__('Name')" icon="magnifying-glass" />
        <flux:select wire:model.live="order" :label="__('Sort by')">
            <option value="name">{{ __('Name') }}</option>
            <option value="completed">{{ __('Finished most recently') }}</option>
        </flux:select>
    </div>

    @if ($enrolments->isEmpty())
        <x-empty-state icon="users" :title="__('No students found')">{{ $search !== '' ? __('Try another name.') : __('There are no students in this course.') }}</x-empty-state>
    @else
        <x-table :aria-label="__('Course completion of each student')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                @foreach ($labels as $label)
                    <th scope="col">{{ $label }}</th>
                @endforeach
                <th scope="col">{{ __('Completed on') }}</th>
            </x-slot:head>
            @foreach ($enrolments as $enrolment)
                <tr wire:key="enrolment-{{ $enrolment->id }}">
                    <th scope="row">{{ $enrolment->user->name }}</th>
                    @foreach ($labels as $key => $label)
                        <td>
                            @if ($met[$enrolment->user_id][$key])
                                <span class="inline-flex items-center gap-1 text-success"><flux:icon.check variant="micro" aria-hidden="true" /> {{ __('Yes') }}</span>
                            @else
                                <span class="text-muted">{{ __('No') }}</span>
                            @endif
                        </td>
                    @endforeach
                    <td>
                        @if ($enrolment->completed_at)
                            <x-datetime :value="$enrolment->completed_at" />
                        @else
                            <span class="text-muted">{{ __('Not finished') }}</span>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$enrolments" class="mt-4" />
    @endif
</div>
