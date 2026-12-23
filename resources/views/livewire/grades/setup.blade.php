@use('App\Enums\Aggregation')
@use('App\Grades\Scales')

<div class="space-y-4">
    @include('livewire.grades.partials.header')

    <div class="flex flex-wrap items-center justify-between gap-3">
        @include('livewire.grades.partials.menu')
        <div class="flex flex-wrap gap-2">
            <flux:button wire:click="newCategory">{{ __('Add category') }}</flux:button>
            <flux:button variant="primary" wire:click="newItem">{{ __('Add grade item') }}</flux:button>
        </div>
    </div>

    @php($rows = $tree->rows())

    @if (count($rows) === 1)
        <x-empty-state icon="chart-bar" :title="__('No grade items yet')">
            {{ __('Assignments and quizzes appear here when you add them to the course.') }}
        </x-empty-state>
    @else
        <form wire:submit="saveWeights" class="space-y-4">
            <x-table :aria-label="__('Grade items and categories')">
                <x-slot:head>
                    <th scope="col"><span class="sr-only">{{ __('Select') }}</span></th>
                    <th scope="col">{{ __('Name') }}</th>
                    <th scope="col">{{ __('Weight') }}</th>
                    <th scope="col">{{ __('Max grade') }}</th>
                    <th scope="col">{{ __('Actions') }}</th>
                </x-slot:head>

                @foreach ($rows as ['kind' => $kind, 'node' => $node, 'depth' => $depth])
                    @php($isRoot = $node->is($tree->root))
                    @php($key = $kind.'-'.($node->id ?? 0))
                    @php($parent = $kind === 'item' ? ($node->category_id ? $course->gradeCategories->find($node->category_id) : $tree->root) : ($course->gradeCategories->find($node->parent_id) ?? $tree->root))

                    <tr wire:key="{{ $key }}">
                        <td>
                            @if ($kind !== 'total')
                                <flux:checkbox wire:model="selected" value="{{ $key }}" :aria-label="__('Select :name', ['name' => $node->displayTitle()])" />
                            @endif
                        </td>
                        <th scope="row" class="min-w-56">
                            {{-- Indented by depth, at most six steps so it still fits a phone. --}}
                            <span class="flex items-center gap-2 {{ $kind === 'item' ? '' : 'font-bold' }}" style="padding-inline-start: {{ min($depth, 6) * 1.25 }}rem">
                                @if ($kind === 'category')
                                    <flux:icon.folder variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                                    <span>{{ $node->name }}</span>
                                @elseif ($kind === 'total')
                                    <span class="text-muted" aria-hidden="true">x̄</span>
                                    <span>{{ $isRoot ? __('Course total') : __(':category total', ['category' => $node->name]) }}<span class="block text-xs font-normal text-muted">{{ $node->aggregation->label() }}</span></span>
                                @else
                                    @if ($node->activity)
                                        <x-activity-icon :type="$node->activity->type" :size="28" />
                                        <a href="{{ route('activities.show', $node->activity_id) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $node->displayTitle() }}</a>
                                    @else
                                        <flux:icon.pencil-square variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                                        <span>{{ $node->displayTitle() }}</span>
                                    @endif
                                @endif
                                @if ($kind !== 'total')
                                    @unless ($node->is_visible)<x-badge tone="warning">{{ $node->hidden_until ? __('Hidden until :date', ['date' => App\Support\LocalTime::display($node->hidden_until)]) : __('Hidden') }}</x-badge>@endunless
                                    @if ($kind === 'item' ? $node->isLocked() : $node->locked)<x-badge>{{ __('Locked') }}</x-badge>@endif
                                @endif
                                @if ($kind !== 'total' && $node->extra_credit && $parent->aggregation->allowsExtraCredit())
                                    <x-badge tone="info">{{ __('Extra credit') }}</x-badge>
                                @endif
                            </span>
                            @if ($kind === 'item' && $node->info)
                                <span class="block max-w-md text-xs font-normal whitespace-pre-line text-muted" style="padding-inline-start: {{ min($depth, 6) * 1.25 }}rem">{{ $node->info }}</span>
                            @endif
                        </th>
                        <td class="tabular-nums">
                            @if ($kind !== 'total' && $parent->aggregation->usesWeights() && ($kind === 'category' || $node->takesPoints()))
                                <span class="flex items-center gap-2">
                                    <input type="text" inputmode="decimal" autocomplete="off" wire:model="weights.{{ $key }}" placeholder="{{ __('auto') }}" aria-label="{{ __('Weight of :name', ['name' => $node->displayTitle()]) }}" @error("weights.$key") aria-invalid="true" @enderror class="w-20 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-ink" />
                                    <span class="text-sm text-muted">{{ isset($computed[$key]) ? number_format($computed[$key], 2).'%' : __('not counted') }}</span>
                                </span>
                                @error("weights.$key")<p role="alert" class="mt-1 text-sm text-danger">{{ $message }}</p>@enderror
                            @elseif ($kind !== 'total' && $parent->aggregation === Aggregation::SimpleWeighted && isset($computed[$key]))
                                <span class="text-sm text-muted">{{ number_format($computed[$key], 2) }}%</span>
                            @endif
                        </td>
                        <td class="tabular-nums">
                            @if ($kind === 'item')
                                {{ $node->takesPoints() ? ($node->type === 'scale' ? $node->scale->name : number_format((float) $node->max_points, 2)) : '–' }}
                            @elseif ($kind === 'total')
                                {{ number_format($maximums[$isRoot ? 0 : $node->id]['max'] ?? ($node->aggregation === Aggregation::Natural ? 0 : (float) $node->max_points), 2) }}
                            @endif
                        </td>
                        <td>
                            <flux:dropdown align="end">
                                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :item', ['item' => $kind === 'total' && ! $isRoot ? __(':category total', ['category' => $node->name]) : $node->displayTitle()])" />
                                <flux:menu>
                                    @if ($kind === 'item')
                                        <flux:menu.item icon="pencil-square" wire:click="editItem({{ $node->id }})">{{ __('Edit grade item') }}</flux:menu.item>
                                        @if ($node->activity_id)
                                            <flux:menu.item icon="cog-6-tooth" :href="route('activities.edit', $node->activity_id)" wire:navigate>{{ __('Edit settings') }}</flux:menu.item>
                                        @endif
                                        <flux:menu.item :icon="$node->is_visible ? 'eye-slash' : 'eye'" wire:click="setReleased({{ $node->id }}, {{ $node->is_visible ? 'false' : 'true' }})">{{ $node->is_visible ? __('Hide marks from students') : __('Release marks') }}</flux:menu.item>
                                        <flux:menu.item :icon="$node->isLocked() ? 'lock-open' : 'lock-closed'" wire:click="setLocked({{ $node->id }}, {{ $node->isLocked() ? 'false' : 'true' }})">{{ $node->isLocked() ? __('Unlock grades') : __('Lock grades') }}</flux:menu.item>
                                    @else
                                        <flux:menu.item icon="pencil-square" wire:click="editCategory({{ $isRoot ? 0 : $node->id }})">{{ $isRoot ? __('Edit course total') : __('Edit category') }}</flux:menu.item>
                                        @unless ($isRoot)
                                            <flux:menu.item icon="eye-slash" wire:click="setCategoryHidden({{ $node->id }}, true)">{{ __('Hide everything inside') }}</flux:menu.item>
                                            <flux:menu.item icon="eye" wire:click="setCategoryHidden({{ $node->id }}, false)" wire:confirm="{{ __('Release every mark in :item? Students with a mark are told.', ['item' => $node->name]) }}">{{ __('Release everything inside') }}</flux:menu.item>
                                            <flux:menu.item icon="lock-closed" wire:click="setCategoryLocked({{ $node->id }}, true)">{{ __('Lock everything inside') }}</flux:menu.item>
                                            <flux:menu.item icon="lock-open" wire:click="setCategoryLocked({{ $node->id }}, false)">{{ __('Unlock everything inside') }}</flux:menu.item>
                                        @endunless
                                    @endif
                                    @if ($kind !== 'total')
                                        <flux:menu.item icon="arrow-up" wire:click="step('{{ $key }}', -1)">{{ __('Move up') }}</flux:menu.item>
                                        <flux:menu.item icon="arrow-down" wire:click="step('{{ $key }}', 1)">{{ __('Move down') }}</flux:menu.item>
                                    @endif
                                    @if ($kind === 'item' && ! $node->activity_id)
                                        <flux:menu.item icon="trash" variant="danger" wire:click="deleteItem({{ $node->id }})" wire:confirm="{{ __('Delete :item? Its marks leave the gradebook and every total.', ['item' => $node->displayTitle()]) }}">{{ __('Delete grade item') }}</flux:menu.item>
                                    @elseif ($kind === 'category')
                                        <flux:menu.item icon="trash" variant="danger" wire:click="deleteCategory({{ $node->id }})" wire:confirm="{{ __('Delete the category :item? What is inside moves up.', ['item' => $node->name]) }}">{{ __('Delete category') }}</flux:menu.item>
                                    @endif
                                </flux:menu>
                            </flux:dropdown>
                        </td>
                    </tr>
                @endforeach
            </x-table>

            <div class="flex flex-wrap items-end justify-between gap-3">
                <div class="flex flex-wrap items-end gap-2">
                    <flux:select wire:model="moveTo" :label="__('Move selected items to')" class="min-w-56">
                        <option value="">{{ __('Directly in the course') }}</option>
                        @foreach ($tree->options() as $id => $name)
                            <option value="{{ $id }}">{{ $name }}</option>
                        @endforeach
                    </flux:select>
                    <flux:button wire:click="moveSelected">{{ __('Move') }}</flux:button>
                </div>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </div>
            <p class="text-sm text-muted">{{ __('Leave a weight empty to work it out. In a natural category typed weights are percentages, and the rest is shared by maximum grade.') }}</p>
        </form>
    @endif

    <flux:modal name="grade-category" class="w-full max-w-2xl">
        @if ($form)
            <form wire:submit="saveCategory" class="space-y-6">
                <flux:heading level="2" size="lg">{{ match ($categoryId) { null => __('Add category'), 0 => __('Edit course total'), default => __('Edit category') } }}</flux:heading>

                @if ($categoryId !== 0)
                    <flux:input wire:model="form.name" maxlength="200" required :label="__('Category name')" />
                @endif

                <flux:select wire:model.live="form.aggregation" :label="__('Aggregation')" :description="Aggregation::tryFrom($form['aggregation'])?->help()">
                    @foreach (Aggregation::cases() as $method)
                        <option value="{{ $method->value }}">{{ $method->label() }}</option>
                    @endforeach
                </flux:select>
                <flux:checkbox wire:model="form.exclude_empty" :label="__('Leave out empty grades')" :description="__('When this is off, work without a mark counts as 0.')" />
                <div class="grid gap-6 sm:grid-cols-2">
                    <flux:input wire:model="form.drop_lowest" type="number" min="0" max="100" :label="__('Drop the lowest')" />
                    <flux:input wire:model="form.keep_highest" type="number" min="0" max="100" :label="__('Keep the highest')" :description="__('0 keeps all.')" />
                </div>

                <div class="grid gap-6 sm:grid-cols-3">
                    @if ($form['aggregation'] !== 'natural')
                        <flux:input wire:model="form.max_points" inputmode="decimal" required :label="__('Maximum grade of the total')" />
                        <flux:input wire:model="form.min_points" inputmode="decimal" :label="__('Minimum grade of the total')" />
                    @endif
                    <flux:input wire:model="form.pass_points" inputmode="decimal" :label="__('Grade to pass')" :description="__('Optional.')" />
                </div>

                @if ($categoryId === 0)
                    <flux:checkbox wire:model="form.hides_partial_total" :label="__('Hide totals while a grade is hidden')" :description="__('Students see no total as long as one of their grades is hidden. When this is off, the total leaves hidden grades out.')" />
                @endif

                @if ($categoryId !== 0)
                    <flux:select wire:model="form.parent_id" :label="__('Parent category')">
                        <option value="">{{ __('Directly in the course') }}</option>
                        @foreach ($tree->options($course->gradeCategories->find($categoryId)) as $id => $name)
                            <option value="{{ $id }}">{{ $name }}</option>
                        @endforeach
                    </flux:select>
                    <flux:input wire:model="form.weight" inputmode="decimal" :label="__('Weight')" :description="__('Leave empty to work it out from the maximum grade.')" />
                    <flux:checkbox wire:model="form.extra_credit" :label="__('Extra credit')" />

                    <flux:checkbox wire:model.live="form.is_visible" :label="__('Released: students can see the marks inside')" :description="__('Changing this changes everything inside too. What you add to a hidden category later is hidden as well.')" />
                    @unless ($form['is_visible'])
                        <x-datetime-input wire:model="form.hidden_until" :label="__('Hidden until')" />
                    @endunless
                    <flux:checkbox wire:model="form.locked" :label="__('Locked: nobody can change the grades inside')" />
                @endif

                <div class="grid gap-6 sm:grid-cols-2">
                    <flux:select wire:model="form.display" :label="$categoryId === 0 ? __('Show grades in this course as') : __('Show the total as')">
                        <option value="">{{ $categoryId === 0 ? __('Points') : __('Course default') }}</option>
                        @foreach (Scales::displays() as $key => $label)
                            <option value="{{ $key }}">{{ $label }}</option>
                        @endforeach
                    </flux:select>
                    <flux:select wire:model="form.decimals" :label="__('Decimal places')">
                        <option value="">{{ $categoryId === 0 ? __('2') : __('Course default') }}</option>
                        @foreach (range(0, 5) as $number)
                            <option value="{{ $number }}">{{ $number }}</option>
                        @endforeach
                    </flux:select>
                </div>

                <div class="flex justify-end">
                    <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                </div>
            </form>
        @endif
    </flux:modal>

    @include('livewire.grades.partials.item-form')
</div>
