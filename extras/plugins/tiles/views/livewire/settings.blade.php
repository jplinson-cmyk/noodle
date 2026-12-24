@use('Addons\Tiles\Models\Tile')

<div>
    <x-page-header :title="__('Tiles')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Tiles'), 'url' => null]]">
        {{ __('Show the sections of this course as tiles with an icon, instead of a list.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    @if ($course->format === 'single')
        <x-alert tone="warning" class="mb-4">
            <p class="font-bold">{{ __('Tiles do nothing in this course') }}</p>
            <p>{{ __('This course has the format "Single activity". It opens its activity at once, so nobody sees its sections.') }}</p>
            <a href="{{ route('courses.edit', $course) }}" wire:navigate class="underline">{{ __('Open the course settings') }}</a>
        </x-alert>
    @elseif ($on && ! $course->showsOneSection())
        <x-alert tone="warning" role="alert" class="mb-4">
            <p class="font-bold">{{ __('The tiles do not show yet') }}</p>
            <p>{{ __('This course shows all sections on one page. Tiles need the course layout "Show one section per page".') }}</p>
            <flux:button size="sm" class="mt-2" wire:click="showOneSection">{{ __('Show one section per page') }}</flux:button>
        </x-alert>
    @endif

    <x-card class="mb-4 flex flex-wrap items-center gap-4">
        <div class="min-w-0 flex-1 basis-72">
            <h2 class="text-xl/6 font-bold">{{ $on ? __('Tiles are on') : __('Tiles are off') }}</h2>
            <p class="mt-1 text-muted">
                {{ $on ? __('With edit mode on you see the list instead, so that you can change the sections.') : __('The course page shows a list. You can choose the icons first and turn the tiles on later.') }}
            </p>
        </div>
        <flux:button :variant="$on ? 'outline' : 'primary'" wire:click="turn({{ $on ? 'false' : 'true' }})">{{ $on ? __('Turn tiles off') : __('Turn tiles on') }}</flux:button>
    </x-card>

    <x-block :title="__('Icons')">
        @if ($sections->isEmpty())
            <p class="text-muted">{{ __('This course has no sections yet. Add them on the course page, with edit mode on.') }}</p>
        @else
            <ul class="divide-y divide-line">
                @foreach ($sections as $section)
                    <li wire:key="section-{{ $section->id }}" class="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                        @include('tiles::icon', ['tile' => $tiles[$section->id]])
                        <span class="min-w-0 flex-1 wrap-anywhere">{{ $section->title }}</span>
                        <flux:button wire:click="edit({{ $section->id }})" :aria-label="__('Change the icon of :title', ['title' => $section->title])">{{ __('Change') }}</flux:button>
                    </li>
                @endforeach
            </ul>
        @endif
    </x-block>

    <flux:modal name="tiles-icon" class="w-full max-w-2xl" :aria-label="__('Icon and colour')">
        <form wire:submit="save" class="space-y-5">
            <div class="pe-8">
                <h2 class="text-xl/6 font-bold">{{ __('Icon and colour') }}</h2>
                <p class="mt-1 text-muted wrap-anywhere">{{ $sections->find($sectionId)?->title }}</p>
            </div>

            @foreach (['icon' => [__('Icon'), Tile::ICONS, 'grid-cols-4 sm:grid-cols-6'], 'colour' => [__('Colour'), Tile::COLOURS, 'grid-cols-3 sm:grid-cols-6']] as $field => [$legend, $choices, $columns])
                <fieldset>
                    <legend class="mb-2 font-bold">{{ $legend }}</legend>
                    <div class="grid {{ $columns }} gap-2">
                        @foreach ($choices as $key => $label)
                            <label class="relative flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-line-strong p-1 text-center text-xs hover:bg-sunk-strong has-checked:border-2 has-checked:border-accent-content has-checked:bg-accent-soft has-checked:font-bold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-content">
                                <input type="radio" class="sr-only" name="{{ $field }}" value="{{ $key }}" wire:model="{{ $field }}">
                                @if ($field === 'icon')
                                    <flux:icon :name="$key" class="size-6" aria-hidden="true" />
                                @else
                                    <span class="size-6 rounded-full bg-current text-kind-{{ $key }}" aria-hidden="true"></span>
                                @endif
                                {{ __($label) }}
                            </label>
                        @endforeach
                    </div>
                    <flux:error :name="$field" />
                </fieldset>
            @endforeach

            <div class="flex flex-wrap justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
