<div>
    <x-page-header :title="__('Restore a course')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Courses'), 'url' => route('admin.index', ['tab' => 'courses'])],
        ['label' => __('Backups'), 'url' => route('admin.backups')],
        ['label' => __('Restore a course'), 'url' => null],
    ]">{{ __('A restore always makes a new, hidden course. Nothing on this site changes.') }}</x-page-header>

    @if ($state)
        <div class="mb-6 max-w-3xl" @if ($state['status'] === 'queued') wire:poll.3s @endif>
            @if ($state['status'] === 'queued')
                <x-alert>{{ __('Restoring :title. You can leave this page; it goes on without you.', ['title' => $state['title']]) }}</x-alert>
            @elseif ($state['status'] === 'failed')
                <x-alert tone="danger" role="alert">{{ __(':title was not restored.', ['title' => $state['title']]) }} {{ $state['error'] }}</x-alert>
            @else
                <x-alert tone="success">
                    <p>{{ __(':title is restored. It is hidden from students until you show it.', ['title' => $state['title']]) }}</p>
                    <p>{{ __('Set passwords, join keys and external tools again: they are never in a backup.') }}</p>
                    @if ($state['notes']['missing_people'])
                        <p>{{ trans_choice('{1} :count person has no account here and was left out, with their work.|[2,*] :count people have no account here and were left out, with their work.', $state['notes']['missing_people']) }}</p>
                    @endif
                    @if ($state['notes']['missing_files'])
                        <p>{{ trans_choice('{1} :count file was left out. It is too large or not an allowed type.|[2,*] :count files were left out. They are too large or not an allowed type.', $state['notes']['missing_files']) }}</p>
                    @endif
                    @if ($state['notes']['check'])
                        <p>{{ __('Hidden until you check their settings: :list', ['list' => implode(', ', array_slice($state['notes']['check'], 0, 20))]) }}</p>
                    @endif
                    <flux:button size="sm" class="mt-3" :href="route('courses.show', $state['course_id'])" wire:navigate>{{ __('Go to the new course') }}</flux:button>
                </x-alert>
            @endif
        </div>
    @endif

    @if ($path === null)
        <x-card class="mb-6 max-w-3xl">
            <h2 class="mb-4 text-xl/6 font-bold">{{ __('Use a file from your computer') }}</h2>
            <form wire:submit="check" class="space-y-4">
                <x-file-input :label="__('Backup file')" :description="__('A zip file made by Noodle, up to :size MB. A larger one has to be made on this site.', ['size' => App\Settings\SettingsRegistry::serverLimitMb()])" accept=".zip" wire:model="file" />
                <flux:button type="submit" variant="primary">{{ __('Continue') }}</flux:button>
            </form>
        </x-card>

        @if ($backups->isNotEmpty())
            <h2 class="mb-3 text-xl/6 font-bold">{{ __('Or use a backup on this site') }}</h2>
            <x-table :aria-label="__('Backups on this site')">
                <x-slot:head>
                    <th scope="col">{{ __('Course') }}</th>
                    <th scope="col">{{ __('Date') }}</th>
                    <th scope="col">{{ __('Contents') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>
                @foreach ($backups as $backup)
                    <tr wire:key="backup-{{ $backup->id }}">
                        <th scope="row" class="min-w-40 font-normal wrap-anywhere">{{ $backup->course->title }}</th>
                        <td class="whitespace-nowrap"><x-datetime :value="$backup->created_at" /></td>
                        <td>{{ $backup->hasPeople() ? __('Course and people') : __('Course only') }}</td>
                        <td><flux:button size="sm" wire:click="useBackup({{ $backup->id }})" :aria-label="__('Choose the backup of :name', ['name' => $backup->course->title])">{{ __('Choose') }}</flux:button></td>
                    </tr>
                @endforeach
            </x-table>
        @endif
    @else
        <x-card class="max-w-3xl">
            <h2 class="mb-2 text-xl/6 font-bold wrap-anywhere">{{ $manifest['title'] }}</h2>
            <p class="mb-6 text-muted">
                {{ __('Made') }} <x-datetime :value="$made" />.
                {{ trans_choice('{1} :count section|[0,*] :count sections', $manifest['sections']) }},
                {{ trans_choice('{1} :count activity|[0,*] :count activities', $manifest['activities']) }}.
                {{ $manifest['people'] ? __('With people and their work.') : __('Without people.') }}
                {{ $manifest['people'] && ! ($manifest['grades'] ?? true) ? __('Without grades.') : '' }}
                {{ $manifest['files'] ? '' : __('Without files.') }}
            </p>
            <form wire:submit="restore" class="space-y-6">
                <flux:input wire:model="title" :label="__('Course full name')" required maxlength="200" />
                <flux:input wire:model="code" :label="__('Course short name')" required maxlength="50" />
                <flux:select wire:model="category_id" :label="__('Course category')" required>
                    <option value="">{{ __('Choose a category') }}</option>
                    @foreach ($categories as $id => $name)
                        <option value="{{ $id }}">{{ $name }}</option>
                    @endforeach
                </flux:select>
                @if ($manifest['people'])
                    <flux:checkbox wire:model="people" :label="__('Include people and their work')" :description="__('People are found by email address. Whoever has no account here is left out.')" />
                @endif
                <div class="flex gap-3">
                    <flux:button type="submit" variant="primary">{{ __('Restore') }}</flux:button>
                    <flux:button wire:click="cancel">{{ __('Cancel') }}</flux:button>
                </div>
            </form>
        </x-card>
    @endif
</div>
