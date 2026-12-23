<x-block :title="__('Course overview')">
    @if ($none)
        <x-empty-state icon="academic-cap" :title="__('You are not enrolled in any courses')">
            {{ __('Your courses, deadlines and marks show here once you join one.') }}
            <x-slot:actions>
                <flux:button :href="route('courses.index')" variant="primary" wire:navigate>{{ __('Browse courses') }}</flux:button>
            </x-slot:actions>
        </x-empty-state>
    @else
        <div class="mb-4 flex flex-wrap items-center gap-2">
            <flux:dropdown>
                <flux:button icon:trailing="chevron-down" :aria-label="__('Show these courses: :now', ['now' => $filters[$filter]])">{{ $filter === 'all' ? __('All') : $filters[$filter] }}</flux:button>
                <flux:menu>
                    @foreach ($filters as $value => $label)
                        <flux:menu.item wire:click="choose('filter', '{{ $value }}')" :icon="$filter === $value ? 'check' : null" :aria-current="$filter === $value ? 'true' : null">{{ $label }}</flux:menu.item>
                        @if (in_array($value, ['all', 'past', 'starred'], true))<flux:menu.separator />@endif
                    @endforeach
                </flux:menu>
            </flux:dropdown>
            <flux:input type="search" wire:model.live.debounce.300ms="search" icon="magnifying-glass" class="w-full sm:w-56" :placeholder="__('Search')" :aria-label="__('Search your courses')" />
            <flux:dropdown class="sm:ms-auto">
                <flux:button icon:trailing="chevron-down" :aria-label="$sorts[$sort]">{{ $sorts[$sort] }}</flux:button>
                <flux:menu>
                    @foreach ($sorts as $value => $label)
                        <flux:menu.item wire:click="choose('sort', '{{ $value }}')" :icon="$sort === $value ? 'check' : null" :aria-current="$sort === $value ? 'true' : null">{{ $label }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
            <flux:dropdown class="max-sm:hidden">
                <flux:button :icon="$layouts[$layout][1]" icon:trailing="chevron-down" :aria-label="__('Layout: :now', ['now' => $layouts[$layout][0]])">{{ $layouts[$layout][0] }}</flux:button>
                <flux:menu>
                    @foreach ($layouts as $value => [$label, $icon])
                        <flux:menu.item wire:click="choose('layout', '{{ $value }}')" :icon="$icon" :aria-current="$layout === $value ? 'true' : null">{{ $label }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
        </div>

        <div class="@container" wire:loading.class="opacity-60">
            @if ($courses->isEmpty())
                <x-empty-state icon="academic-cap" :title="__('No courses')" />
            @else
                <ul class="{{ $layout === 'card' ? 'grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4' : 'grid gap-4 sm:flex sm:flex-col sm:gap-0 sm:divide-y sm:divide-line' }}">
                    @foreach ($courses as $course)
                        @include('livewire.home.course-item')
                    @endforeach
                </ul>
            @endif
        </div>

        @if ($courses->total() > 12)
            <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
                <flux:dropdown>
                    <flux:button size="sm" icon:trailing="chevron-down" :aria-label="__('Courses per page: :now', ['now' => $size === 'all' ? __('All') : $size])">{{ __('Show :count', ['count' => $size === 'all' ? __('all') : $size]) }}</flux:button>
                    <flux:menu>
                        @foreach (['12' => '12', '24' => '24', 'all' => __('All')] as $value => $label)
                            <flux:menu.item wire:click="choose('size', '{{ $value }}')">{{ $label }}</flux:menu.item>
                        @endforeach
                    </flux:menu>
                </flux:dropdown>
                {{ $courses->links() }}
            </div>
        @endif
    @endif
</x-block>
