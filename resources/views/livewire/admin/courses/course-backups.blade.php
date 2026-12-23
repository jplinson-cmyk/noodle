<div>
    <x-page-header :title="__('Backup')" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Backup'), 'url' => null],
    ]" />

    <x-course-nav :course="$course" />

    <x-card class="mb-6 max-w-3xl">
        <h2 class="mb-2 text-xl/6 font-bold">{{ __('Make a backup') }}</h2>
        <p class="mb-4 text-muted">{{ __('One file with the settings, sections, activities, question bank and gradebook setup. Passwords, join keys and badges are not in it.') }}</p>
        <form wire:submit="start" class="space-y-4">
            <flux:checkbox wire:model="files" :label="__('Include files')" />
            @if ($mayTakePeople)
                <flux:checkbox wire:model.live="people" :label="__('Include enrolled people and their work')" :description="__('Names, email addresses, submitted work, posts and marks. Keep such a file safe.')" />
                @if ($people)
                    <flux:checkbox wire:model="grades" :label="__('Include grades')" :description="__('Marks and feedback from teachers. Without them, work comes back unmarked. Quiz answers and peer reviews keep their own scores.')" />
                @endif
            @endif
            <flux:error name="start" />
            <flux:button type="submit" variant="primary">{{ __('Back up now') }}</flux:button>
        </form>
    </x-card>

    <h2 class="mb-3 text-xl/6 font-bold">{{ __('Backups of this course') }}</h2>
    @if ($backups->isEmpty())
        <x-empty-state icon="archive-box" :title="__('No backups yet')" />
    @else
        <div @if ($backups->whereIn('status', App\Models\Backup::UNFINISHED)->isNotEmpty()) wire:poll.5s @endif>
            <x-table :aria-label="__('Backups of this course')">
                <x-slot:head>
                    <th scope="col">{{ __('Date') }}</th>
                    <th scope="col">{{ __('Made by') }}</th>
                    <th scope="col">{{ __('Contents') }}</th>
                    <th scope="col">{{ __('Size') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>
                @include('livewire.admin.courses.backup-rows')
            </x-table>
        </div>
    @endif
</div>
