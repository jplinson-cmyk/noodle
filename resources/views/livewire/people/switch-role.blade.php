<div class="space-y-6">
    <x-page-header :title="__('Switch role')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Switch role'), 'url' => null]]" />

    <x-course-nav :course="$course" />

    @if ($current)
        <x-alert>
            <p>{{ __('You see this course as: :role.', ['role' => __(Str::ucfirst($current))]) }}</p>
            <flux:button variant="primary" size="sm" class="mt-2" wire:click="stop">{{ __('Return to my normal role') }}</flux:button>
        </x-alert>
    @endif

    <p class="max-w-3xl">{{ __('Look at this course the way someone else sees it. This changes nothing for other people, and work you do while trying out a role is not saved. For a real test, use a separate student account.') }}</p>

    <ul class="max-w-3xl space-y-3">
        @foreach ([
            'student' => [__('Student'), __('Sees what is open to the class, without your editing and marking tools.')],
            'assistant' => [__('Assistant'), __('Marks work and sees hidden items, but cannot change the course.')],
            'guest' => [__('Guest'), __('Reads the course without being in it.')],
        ] as $role => [$label, $text])
            <li>
                <x-card class="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h2 class="text-lg font-bold">{{ $label }}</h2>
                        <p class="text-muted">{{ $text }}</p>
                    </div>
                    <flux:button wire:click="start('{{ $role }}')" :disabled="$current === $role" :aria-label="__('Switch to :role', ['role' => $label])">{{ __('Switch') }}</flux:button>
                </x-card>
            </li>
        @endforeach
    </ul>

    <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
</div>
