<div>
    <x-page-header :title="__('Reset course')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Reset course'), 'url' => null]]">
        {{ __('Empties the course of people and their work, so you can use it again. Sections, activities and teachers stay.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    @if ($result)
        <div class="mb-6" role="status">
            <flux:heading level="2" class="mb-3">{{ __('Result') }}</flux:heading>
            <x-table :aria-label="__('Result of the reset')">
                <x-slot:head>
                    <th scope="col">{{ __('Item') }}</th>
                    <th scope="col">{{ __('Status') }}</th>
                </x-slot:head>
                @foreach ($result as $step)
                    <tr>
                        <th scope="row">{{ $step['label'] }}</th>
                        <td>
                            @if ($step['done'])
                                <x-badge tone="success">{{ __('OK') }}</x-badge>
                            @else
                                <x-badge tone="danger">{{ __('Error') }}</x-badge> {{ __('Nothing was changed here. The server log has the reason.') }}
                            @endif
                        </td>
                    </tr>
                @endforeach
            </x-table>
        </div>
    @endif

    <x-alert tone="warning" class="mb-4">{{ __('A reset cannot be undone. Make a backup of the course first if you may need the work or the marks.') }}</x-alert>

    <form wire:submit="review">
        <x-form-section :title="__('General')" open>
            <x-datetime-input wire:model="starts_at" :label="__('New course start date')" />
            <x-datetime-input wire:model="ends_at" :label="__('New course end date')" />
            <p class="text-sm text-muted">{{ __('Leave a date empty to keep it. The dates of activities do not move.') }}</p>
            <flux:checkbox wire:model="events" :label="__('Delete course events')" />
        </x-form-section>

        <x-form-section :title="__('Completion')">
            <flux:checkbox wire:model="completion" :label="__('Delete completion data')" />
        </x-form-section>

        <x-form-section :title="__('Enrolments')">
            <flux:checkbox.group wire:model="roles" :label="__('Unenrol users')">
                <flux:checkbox value="student" :label="trans_choice('Student (:count person)|Students (:count people)', $students)" />
                <flux:checkbox value="assistant" :label="__('Assistants')" />
            </flux:checkbox.group>
        </x-form-section>

        <x-form-section :title="__('Gradebook')">
            <flux:checkbox wire:model="grades" :label="__('Delete all grades')" :description="__('Grade items and categories stay.')" />
            <flux:checkbox wire:model="grade_items" :label="__('Delete grade items and categories')" :description="__('Items added by hand go with their grades. The grade item of an activity stays.')" />
        </x-form-section>

        @if ($kinds->isNotEmpty())
            <x-form-section :title="__('Activities')">
                <flux:checkbox.group wire:model="types" :label="__('Delete people\'s work in')">
                    @foreach ($kinds as $key => $type)
                        <flux:checkbox :value="$key" :label="$type->label()" wire:key="type-{{ $key }}" />
                    @endforeach
                </flux:checkbox.group>
            </x-form-section>
        @endif

        <flux:error name="nothing" />

        <x-sticky-footer>
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="danger">{{ __('Reset course') }}</flux:button>
                <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </x-sticky-footer>
    </form>

    <flux:modal name="reset-course" class="max-w-lg">
        <form wire:submit="run" class="space-y-4">
            <flux:heading size="lg">{{ __('Reset :course?', ['course' => $course->title]) }}</flux:heading>
            <p>{{ __('This cannot be undone. It will:') }}</p>
            <ul class="list-disc space-y-1 ps-5">
                @if ($starts_at || $ends_at) <li>{{ __('change the course dates') }}</li> @endif
                @if ($events) <li>{{ __('delete the course events') }}</li> @endif
                @foreach ($kinds->only($types) as $type)
                    <li>{{ __('delete all work in: :type', ['type' => $type->label()]) }}</li>
                @endforeach
                @if ($completion) <li>{{ __('delete all completion data') }}</li> @endif
                @if ($grades) <li>{{ __('delete all grades') }}</li> @endif
                @if ($grade_items) <li>{{ __('delete the grade categories, and the grade items added by hand with their grades') }}</li> @endif
                @if (in_array('student', $roles)) <li>{{ trans_choice('unenrol :count student|unenrol :count students', $students) }}</li> @endif
                @if (in_array('assistant', $roles)) <li>{{ __('unenrol the assistants') }}</li> @endif
            </ul>
            <flux:input wire:model="confirmation" :label="__('Type :code to confirm', ['code' => $course->code])" autocomplete="off" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="danger">{{ __('Reset course') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
