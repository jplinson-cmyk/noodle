<div>
    <x-page-header :title="__('Edit course settings')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Settings'), 'url' => null]]" />

    <x-course-nav :course="$course" />

    <form wire:submit="save">
        @include('livewire.courses.fields')

        <x-form-section :title="__('Joining with a key')">
            <p>
                {{ $course->self_enrolment ? __('Anyone signed in who has this key can join as a student while the course is shown.') : __('Off. Only teachers and site managers can add people.') }}
            </p>

            @if ($course->self_enrolment)
                <flux:input readonly copyable :value="$course->enrolment_key" :label="__('Course key')" />
                <flux:input readonly copyable :value="route('courses.join', $course)" :label="__('Page where students type the key')" />

                <div class="flex flex-wrap gap-3">
                    <flux:button wire:click="openSelfEnrolment" wire:confirm="{{ __('Make a new key? The old one stops working at once.') }}">{{ __('Make a new key') }}</flux:button>
                    <flux:button wire:click="closeSelfEnrolment">{{ __('Turn off') }}</flux:button>
                </div>
            @else
                <flux:button wire:click="openSelfEnrolment">{{ __('Turn on and make a key') }}</flux:button>
            @endif
        </x-form-section>

        @can('delete', $course)
            <x-form-section :title="__('Delete course')">
                <p>{{ __('Nobody can open a deleted course. Work and marks are kept, and a site manager can restore it from the course list.') }}</p>
                <flux:button variant="danger" wire:click="delete" wire:confirm="{{ __('Delete :course? A site manager can restore it later.', ['course' => $course->title]) }}">{{ __('Delete course') }}</flux:button>
            </x-form-section>
        @endcan

        <x-sticky-footer>
            <div class="flex flex-wrap gap-2">
                <flux:button variant="primary" wire:click="save(false)">{{ __('Save and return') }}</flux:button>
                <flux:button type="submit" variant="primary">{{ __('Save and display') }}</flux:button>
                <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
            </div>
        </x-sticky-footer>
    </form>
</div>
