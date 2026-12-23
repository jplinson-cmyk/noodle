@php
    $orders = [[__('Name, A to Z'), 'name', false], [__('Name, Z to A'), 'name', true], [__('ID number, ascending'), 'idnumber', false], [__('ID number, descending'), 'idnumber', true]];
@endphp
<div>
    <x-page-header :title="__('Manage courses and categories')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Courses'), 'url' => route('admin.index', ['tab' => 'courses'])],
        ['label' => __('Manage courses and categories'), 'url' => null],
    ]">
        <x-slot:actions>
            <flux:select wire:model.live="parts" size="sm" class="w-auto!" :aria-label="__('What to show')">
                <option value="both">{{ __('Categories and courses') }}</option>
                <option value="categories">{{ __('Categories') }}</option>
                <option value="courses">{{ __('Courses') }}</option>
            </flux:select>
        </x-slot:actions>
    </x-page-header>

    <flux:error name="category" class="mb-4" />

    <div @class(['grid items-start gap-4', 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' => ! in_array($parts, ['categories', 'courses'], true)])>
        @if ($parts !== 'courses')
            <x-block :title="__('Course categories')">
                <x-slot:actions>
                    <flux:dropdown position="bottom" align="end">
                        <flux:button size="sm" variant="ghost" icon="bars-arrow-down">{{ __('Sort') }}</flux:button>
                        <flux:menu>
                            @foreach ($orders as [$label, $by, $down])
                                <flux:menu.item wire:click="sortCategories(null, '{{ $by }}', {{ Js::from($down) }})">{{ $label }}</flux:menu.item>
                            @endforeach
                        </flux:menu>
                    </flux:dropdown>
                </x-slot:actions>

                <flux:button size="sm" icon="plus" :href="route('admin.categories.create')" wire:navigate class="mb-3">{{ __('Create new category') }}</flux:button>

                @if ($tree->isEmpty())
                    <x-empty-state icon="folder" :title="__('No categories yet')">{{ __('Every course needs a category.') }}</x-empty-state>
                @else
                    <ul class="divide-y divide-line">
                        @foreach ($tree as $row)
                            @php($item = $row['category'])
                            <li wire:key="category-{{ $item->id }}" @class(['flex items-center gap-1 py-1', 'text-muted' => $row['hidden']]) style="padding-inline-start: {{ min($row['depth'], 6) * 1.25 }}rem">
                                <button type="button" wire:click="choose({{ $item->id }})" @if ($category?->is($item) && ! $everywhere) aria-current="true" @endif
                                    class="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-start wrap-anywhere hover:bg-paper aria-[current]:bg-accent-soft aria-[current]:font-bold">
                                    @if ($row['depth'])<span class="sr-only">{{ __('Level :n:', ['n' => $row['depth'] + 1]) }}</span>@endif
                                    <span class="min-w-0">{{ $item->name }}</span>
                                    @if ($row['hidden'])<x-badge>{{ $item->visible ? __('Hidden by the category around it') : __('Hidden') }}</x-badge>@endif
                                    <span class="ms-auto shrink-0 text-sm text-muted tabular-nums">{{ trans_choice('{1} :count course|[0,*] :count courses', $item->courses_count) }}</span>
                                </button>
                                <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="moveUp({{ $item->id }})" :disabled="$row['first']" :aria-label="__('Move :name up', ['name' => $item->name])" />
                                <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="moveDown({{ $item->id }})" :disabled="$row['last']" :aria-label="__('Move :name down', ['name' => $item->name])" />
                                <flux:dropdown position="bottom" align="end">
                                    <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :name', ['name' => $item->name])" />
                                    <flux:menu>
                                        <flux:menu.item icon="pencil" :href="route('admin.categories.edit', $item)" wire:navigate>{{ __('Edit') }}</flux:menu.item>
                                        <flux:menu.item icon="plus" :href="route('admin.categories.create', ['parent' => $item->id])" wire:navigate>{{ __('Create subcategory') }}</flux:menu.item>
                                        @if ($item->visible)
                                            <flux:menu.item icon="eye-slash" wire:click="hideCategory({{ $item->id }})">{{ __('Hide') }}</flux:menu.item>
                                        @else
                                            <flux:menu.item icon="eye" wire:click="showCategory({{ $item->id }})">{{ __('Show') }}</flux:menu.item>
                                        @endif
                                        <flux:menu.submenu :heading="__('Sort subcategories')" icon="bars-arrow-down">
                                            @foreach ($orders as [$label, $by, $down])
                                                <flux:menu.item wire:click="sortCategories({{ $item->id }}, '{{ $by }}', {{ Js::from($down) }})">{{ $label }}</flux:menu.item>
                                            @endforeach
                                        </flux:menu.submenu>
                                        <flux:menu.separator />
                                        <flux:menu.item icon="trash" variant="danger" wire:click="askDelete({{ $item->id }})">{{ __('Delete') }}</flux:menu.item>
                                    </flux:menu>
                                </flux:dropdown>
                            </li>
                        @endforeach
                    </ul>
                @endif
            </x-block>
        @endif

        @if ($parts !== 'categories')
            <x-block :title="$everywhere || ! $category ? __('All courses') : __('Courses in :name', ['name' => $category->name])">
                <div class="mb-4 flex flex-wrap items-end gap-3">
                    <flux:input wire:model.live.debounce.300ms="search" type="search" size="sm" icon="magnifying-glass" :label="__('Search all courses')" class="min-w-48 flex-1" />
                    <flux:select wire:model.live="status" size="sm" :label="__('Status')" class="w-auto!">
                        <option value="">{{ __('All') }}</option>
                        <option value="shown">{{ __('Shown') }}</option>
                        <option value="hidden">{{ __('Hidden') }}</option>
                        <option value="deleted">{{ __('Deleted') }}</option>
                    </flux:select>
                    <flux:select wire:model.live="sort" size="sm" :label="__('Sort by')" class="w-auto!">
                        <option value="title">{{ __('Full name') }}</option>
                        <option value="code">{{ __('Short name') }}</option>
                        <option value="newest">{{ __('Newest first') }}</option>
                    </flux:select>
                    <flux:button size="sm" icon="plus" :href="route('courses.create', $category ? ['category' => $category->id] : [])" wire:navigate>{{ __('Create new course') }}</flux:button>
                </div>

                @if ($courses->isEmpty())
                    <x-empty-state icon="book-open" :title="__('No courses here')">{{ $search !== '' || $status !== '' ? __('Change the search or the status.') : __('Create one, or choose another category.') }}</x-empty-state>
                @else
                    <ul class="divide-y divide-line">
                        @foreach ($courses as $item)
                            <li wire:key="course-{{ $item->id }}" @class(['flex flex-wrap items-center gap-2 py-2', 'text-muted' => ! $item->is_published])>
                                @if ($item->trashed())
                                    <span class="min-w-40 flex-1 wrap-anywhere">{{ $item->title }} <span class="text-sm">({{ $item->code }})</span></span>
                                    <x-badge tone="danger">{{ __('Deleted') }}</x-badge>
                                    <flux:button size="sm" wire:click="restoreCourse({{ $item->id }})" :aria-label="__('Bring back :name', ['name' => $item->title])">{{ __('Bring back') }}</flux:button>
                                @else
                                    <flux:checkbox wire:model="picked" value="{{ $item->id }}" :aria-label="__('Select :name', ['name' => $item->title])" />
                                    <button type="button" wire:click="showDetails({{ $item->id }})" class="min-h-10 min-w-40 flex-1 rounded-sm px-1 text-start wrap-anywhere hover:underline">
                                        {{ $item->title }} <span class="text-sm text-muted">({{ $item->code }})</span>
                                    </button>
                                    @unless ($item->is_published)<x-badge>{{ $item->hidden_by_category ? __('Hidden by its category') : __('Hidden') }}</x-badge>@endunless
                                    <span class="flex">
                                        <flux:button size="sm" variant="ghost" icon="cog-6-tooth" :href="route('courses.edit', $item)" wire:navigate :aria-label="__('Edit settings of :name', ['name' => $item->title])" />
                                        @if ($item->is_published)
                                            <flux:button size="sm" variant="ghost" icon="eye" wire:click="hideCourse({{ $item->id }})" :aria-label="__('Hide :name', ['name' => $item->title])" />
                                        @else
                                            <flux:button size="sm" variant="ghost" icon="eye-slash" wire:click="showCourse({{ $item->id }})" :aria-label="__('Show :name', ['name' => $item->title])" />
                                        @endif
                                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="deleteCourse({{ $item->id }})" wire:confirm="{{ __('Delete the course :name? People lose access. An administrator can bring it back.', ['name' => $item->title]) }}" :aria-label="__('Delete :name', ['name' => $item->title])" />
                                    </span>
                                @endif
                            </li>
                        @endforeach
                    </ul>

                    <flux:pagination :paginator="$courses" class="mt-4" />

                    @if ($status !== 'deleted')
                        <form wire:submit="moveCourses" class="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
                            <flux:select wire:model="moveTo" size="sm" :label="__('Move selected courses to')" class="min-w-48 flex-1">
                                <option value="">{{ __('Choose a category') }}</option>
                                @foreach ($names as $id => $name)
                                    <option value="{{ $id }}">{{ $name }}</option>
                                @endforeach
                            </flux:select>
                            <flux:button type="submit" size="sm">{{ __('Move') }}</flux:button>
                        </form>
                        <flux:error name="picked" />
                    @endif
                @endif
            </x-block>
        @endif
    </div>

    @if ($course)
        <x-block :title="$course->title" class="mt-4" wire:key="details-{{ $course->id }}">
            <dl class="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
                <dt class="font-bold">{{ __('Short name') }}</dt><dd class="wrap-anywhere">{{ $course->code }}</dd>
                <dt class="font-bold">{{ __('ID number') }}</dt><dd class="wrap-anywhere">{{ $course->id_number ?? '-' }}</dd>
                <dt class="font-bold">{{ __('Category') }}</dt><dd class="wrap-anywhere">{{ $names[$course->category_id] ?? $course->category?->name }}</dd>
                <dt class="font-bold">{{ __('Shown to students') }}</dt><dd>{{ $course->is_published ? __('Yes') : __('No') }}</dd>
                <dt class="font-bold">{{ __('People') }}</dt><dd>{{ $course->enrolments_count }}</dd>
                <dt class="font-bold">{{ __('Sections') }}</dt><dd>{{ $course->sections_count }}</dd>
                <dt class="font-bold">{{ __('Activities') }}</dt><dd>{{ $course->activities_count }}</dd>
            </dl>
            <div class="mt-4 flex flex-wrap gap-2">
                <flux:button size="sm" :href="route('courses.show', $course)" wire:navigate>{{ __('View') }}</flux:button>
                <flux:button size="sm" :href="route('courses.edit', $course)" wire:navigate>{{ __('Edit') }}</flux:button>
                <flux:button size="sm" :href="route('courses.participants', $course)" wire:navigate>{{ __('Enrolled users') }}</flux:button>
                <flux:button size="sm" :href="route('courses.backups', $course)" wire:navigate>{{ __('Backup') }}</flux:button>
                <flux:button size="sm" :href="route('admin.restore')" wire:navigate>{{ __('Restore') }}</flux:button>
            </div>
        </x-block>
    @endif

    <flux:modal name="delete-category" class="max-w-lg">
        <form wire:submit="deleteCategory" class="space-y-4">
            <flux:heading size="lg">{{ __('Delete the category :name?', ['name' => $doomed?->name]) }}</flux:heading>
            <p>{{ __('Its courses and subcategories move to the category you choose. An empty category needs no choice.') }}</p>
            <flux:select wire:model="deleteInto" :label="__('Move contents to')">
                <option value="">{{ __('Nothing to move') }}</option>
                @foreach ($names as $id => $name)
                    @continue($id === $deleting)
                    <option value="{{ $id }}">{{ $name }}</option>
                @endforeach
            </flux:select>
            <flux:error name="category" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="danger">{{ __('Delete') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
