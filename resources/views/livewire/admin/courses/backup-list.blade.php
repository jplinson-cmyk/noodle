<div>
    <x-page-header :title="__('Backups')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Courses'), 'url' => route('admin.index', ['tab' => 'courses'])],
        ['label' => __('Backups'), 'url' => null],
    ]">
        {{ __('To make one, open a course and choose Backup in its More menu.') }}
        <x-slot:actions>
            <flux:button :href="route('admin.restore')" wire:navigate>{{ __('Restore a course') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <flux:input wire:model.live.debounce.300ms="search" type="search" icon="magnifying-glass" :label="__('Search by course')" class="mb-4 max-w-sm" />

    @if ($backups->isEmpty())
        <x-empty-state icon="archive-box" :title="$search === '' ? __('No backups yet') : __('No backups match')" />
    @else
        <div @if ($backups->whereIn('status', App\Models\Backup::UNFINISHED)->isNotEmpty()) wire:poll.5s @endif>
            <x-table :aria-label="__('Backups')">
                <x-slot:head>
                    <th scope="col">{{ __('Course') }}</th>
                    <th scope="col">{{ __('Date') }}</th>
                    <th scope="col">{{ __('Made by') }}</th>
                    <th scope="col">{{ __('Contents') }}</th>
                    <th scope="col">{{ __('Size') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>
                @include('livewire.admin.courses.backup-rows', ['withCourse' => true])
            </x-table>
        </div>
        <flux:pagination :paginator="$backups" class="mt-4" />
    @endif
</div>
