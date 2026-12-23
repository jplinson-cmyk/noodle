{{-- One enrolment, its groups, and the bulk edit and delete dialogs of the participants page. --}}
<flux:modal name="enrolment" class="w-full max-w-lg">
    @if ($open)
        <form wire:submit="saveEnrolment" class="space-y-6">
            <flux:heading size="lg">{{ __('Enrolment of :name', ['name' => $open->user->name]) }}</flux:heading>

            <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
                <dt class="text-muted">{{ __('Enrolment method') }}</dt>
                <dd>{{ $open->enrolmentMethod?->name ?: __(App\People\EnrolmentMethods::TYPES[$open->method] ?? $open->method) }}</dd>
                <dt class="text-muted">{{ __('Enrolled on') }}</dt>
                <dd><x-datetime :value="$open->created_at" /></dd>
                <dt class="text-muted">{{ __('Enrolled by') }}</dt>
                <dd>{{ $open->enrolledBy->name ?? __('Not recorded') }}</dd>
            </dl>

            @if ($open->method === 'cohort')
                <p class="text-muted">{{ __('This person is here through a cohort. Take them out of the cohort to take them out of the course.') }}</p>
            @else
            @include('livewire.courses.enrolment-fields')

            <div class="flex flex-wrap justify-between gap-2">
                <flux:modal.trigger name="enrolment-remove">
                    <flux:button variant="danger">{{ __('Unenrol') }}</flux:button>
                </flux:modal.trigger>
                <div class="flex gap-2">
                    <flux:modal.close>
                        <flux:button>{{ __('Cancel') }}</flux:button>
                    </flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </div>
            </div>
            @endif
        </form>
    @endif
</flux:modal>

<flux:modal name="enrolment-remove" class="w-full max-w-lg">
    @if ($open)
        <div class="space-y-6">
            <flux:heading size="lg">{{ __('Unenrol :name from :course?', ['name' => $open->user->name, 'course' => $course->title]) }}</flux:heading>
            <p>{{ __('They lose access to the course and leave its groups. Their work and marks are kept. To keep somebody from enrolling again with a key, suspend them instead.') }}</p>
            <div class="flex justify-end gap-2">
                <flux:modal.close>
                    <flux:button>{{ __('Cancel') }}</flux:button>
                </flux:modal.close>
                <flux:button variant="danger" wire:click="end({{ $open->id }})">{{ __('Unenrol') }}</flux:button>
            </div>
        </div>
    @endif
</flux:modal>

<flux:modal name="groups" class="w-full max-w-md">
    @if ($open)
        <form wire:submit="saveGroups" class="space-y-6">
            <flux:heading size="lg">{{ __('Groups of :name', ['name' => $open->user->name]) }}</flux:heading>
            <flux:checkbox.group wire:model="memberOf" :label="__('Groups')">
                @foreach ($courseGroups as $option)
                    <flux:checkbox wire:key="member-{{ $option->id }}" :value="$option->id" :label="$option->name" />
                @endforeach
            </flux:checkbox.group>
            <div class="flex justify-end gap-2">
                <flux:modal.close>
                    <flux:button>{{ __('Cancel') }}</flux:button>
                </flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </div>
        </form>
    @endif
</flux:modal>

<flux:modal name="selected-edit" class="w-full max-w-lg">
    <form wire:submit="saveSelected" class="space-y-6">
        <flux:heading size="lg">{{ trans_choice('{1}Edit 1 enrolment|[0,*]Edit :count enrolments', count($selected)) }}</flux:heading>
        <p class="text-muted">{{ __('What you do not change here stays as it is for each person.') }}</p>
        <flux:select wire:model="newStatus" :label="__('Status')">
            <option value="">{{ __('Keep as it is') }}</option>
            <option value="active">{{ __('Active') }}</option>
            <option value="suspended">{{ __('Suspended') }}</option>
        </flux:select>
        <div class="space-y-3" x-data>
            <flux:checkbox wire:model="changeStarts" :label="__('Change when the enrolments start')" />
            <div x-show="$wire.changeStarts" x-cloak>
                <x-datetime-input wire:model="starts" :label="__('Enrolment starts')" :description="__('Empty means at once.')" />
            </div>
            <flux:checkbox wire:model="changeEnds" :label="__('Change when the enrolments end')" />
            <div x-show="$wire.changeEnds" x-cloak>
                <x-datetime-input wire:model="ends" :label="__('Enrolment ends')" :description="__('Empty means never.')" />
            </div>
        </div>
        <div class="flex justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
        </div>
    </form>
</flux:modal>

<flux:modal name="selected-remove" class="w-full max-w-lg">
    <div class="space-y-6">
        <flux:heading size="lg">{{ trans_choice('{1}Unenrol 1 person?|[0,*]Unenrol :count people?', count($selected)) }}</flux:heading>
        <p>{{ __('They lose access to :course and leave its groups. Their work and marks are kept.', ['course' => $course->title]) }}</p>
        <div class="flex justify-end gap-2">
            <flux:modal.close>
                <flux:button>{{ __('Cancel') }}</flux:button>
            </flux:modal.close>
            <flux:button variant="danger" wire:click="removeSelected">{{ __('Unenrol') }}</flux:button>
        </div>
    </div>
</flux:modal>
