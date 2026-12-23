@php
    // A phone hides these columns and shows their facts under the name instead.
    $wide = 'max-lg:hidden';
    $menu = 'rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-ink';
    $heading = fn (string $column, string $label, string $class = '') => view('livewire.quizzes.authoring.partials.sort-heading', compact('column', 'label', 'class') + ['sort' => $sort, 'descending' => $descending]);
@endphp

<div>
    <x-page-header :title="__('Question bank')" :breadcrumbs="[
        ['label' => __('My courses'), 'url' => route('my.courses')],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => __('Question bank'), 'url' => null],
    ]" />
    <x-course-nav :course="$course" />
    <x-tabs :label="__('Question bank')" :items="$tabs" />

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-sunk px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    <div class="mb-4 max-w-xl">
        @include('livewire.quizzes.authoring.partials.category-fields', ['field' => 'category_id', 'live' => true, 'label' => __('Select a category'), 'subLabel' => __('Also show questions from subcategories')])
        @if ($category->info)
            <x-markdown :text="$category->info" class="mt-3 text-sm" />
        @endif
    </div>

    @include('livewire.quizzes.authoring.partials.bank-filters')

    <div class="mb-4">
        <flux:button variant="primary" icon="plus" x-on:click="$dispatch('choose-type', { url: {{ Js::from(route('courses.questions.create', ['course' => $course, 'category' => $category->id])) }} })">{{ __('Create a new question') }}</flux:button>
    </div>

    <div id="bank-table" tabindex="-1">
        @if ($questions->isEmpty())
            <x-empty-state icon="question-mark-circle" :title="$filtered ? __('No questions match') : __('No questions yet')">
                {{ $filtered ? __('Clear the filters or look in another category.') : __('Create the first question of this category, or import some from a file.') }}
            </x-empty-state>
        @else
            <x-table :aria-label="__('Questions')">
                <x-slot:head>
                    <th scope="col">
                        <input type="checkbox" class="size-4 accent-(--color-accent)" aria-label="{{ __('Select all on this page') }}"
                            x-on:change="$wire.selected = $event.target.checked ? @js($questions->pluck('id')->map(strval(...))->all()) : []">
                    </th>
                    {{ $heading('name', __('Question')) }}
                    {{ $heading('type', __('Type'), $wide) }}
                    <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
                    {{ $heading('status', __('Status'), $wide) }}
                    <th scope="col" class="{{ $wide }}">{{ __('Version') }}</th>
                    <th scope="col" class="{{ $wide }}">{{ __('Usage') }}</th>
                    <th scope="col" class="{{ $wide }}">{{ __('Last used') }}</th>
                    {{ $heading('created_at', __('Created by'), $wide) }}
                    {{ $heading('updated_at', __('Last changed'), $wide) }}
                </x-slot:head>
                @foreach ($questions as $question)
                    @php $name = $question->latestVersion->name; @endphp
                    <tr wire:key="question-{{ $question->id }}">
                        <td><input type="checkbox" value="{{ $question->id }}" wire:model="selected" class="size-4 accent-(--color-accent)" aria-label="{{ __('Select :question', ['question' => $name]) }}"></td>
                        <th scope="row" class="text-start font-normal lg:min-w-56">
                            <a href="{{ route('courses.questions.edit', ['course' => $course, 'question' => $question->id]) }}" wire:navigate class="font-medium wrap-anywhere text-accent-content hover:underline">{{ $name }}</a>
                            @if ($question->id_number) <x-badge>{{ $question->id_number }}</x-badge> @endif
                            <span class="block text-sm wrap-anywhere text-muted">{{ Str::limit(Str::squish($question->latestVersion->text), 100) }}</span>
                            @if ($question->tags->isNotEmpty())
                                <span class="mt-1 flex flex-wrap gap-1"><span class="sr-only">{{ __('Tags') }}:</span>@foreach ($question->tags as $one)<x-badge tone="info">{{ $one->tag }}</x-badge>@endforeach</span>
                            @endif
                            <dl data-phone-facts class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-sm lg:hidden">
                                <dt class="text-muted">{{ __('Type') }}</dt>
                                <dd>{{ $question->type->label() }}</dd>
                                <dt class="text-muted">{{ __('Status') }}</dt>
                                <dd>@include('livewire.quizzes.authoring.partials.status-menu')</dd>
                                <dt class="text-muted">{{ __('Version') }}</dt>
                                <dd>{{ __('v:number', ['number' => $question->latestVersion->number]) }}</dd>
                                <dt class="text-muted">{{ __('Usage') }}</dt>
                                <dd>{{ trans_choice('{0}Not used|{1}:count quiz|[2,*]:count quizzes', $question->quizzes_count) }}</dd>
                                <dt class="text-muted">{{ __('Last used') }}</dt>
                                <dd>@if ($question->last_used_at)<x-datetime :value="Illuminate\Support\Carbon::parse($question->last_used_at)" />@else{{ __('Never') }}@endif</dd>
                                <dt class="text-muted">{{ __('Created by') }}</dt>
                                <dd>{{ $question->creator->name ?? __('Unknown') }}, <x-datetime :value="$question->created_at" /></dd>
                                <dt class="text-muted">{{ __('Last changed') }}</dt>
                                <dd>{{ $question->latestVersion->creator->name ?? __('Unknown') }}, <x-datetime :value="$question->updated_at" /></dd>
                            </dl>
                        </th>
                        <td class="{{ $wide }}" title="{{ $question->type->label() }}"><flux:icon :name="$question->type->icon()" variant="mini" class="text-muted" aria-hidden="true" /><span class="sr-only">{{ $question->type->label() }}</span></td>
                        <td>
                            <flux:dropdown position="bottom" align="start">
                                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :question', ['question' => $name])" />
                                <flux:menu>
                                    <flux:menu.item icon="pencil-square" :href="route('courses.questions.edit', ['course' => $course, 'question' => $question->id])" wire:navigate>{{ __('Edit question') }}</flux:menu.item>
                                    <flux:menu.item icon="document-duplicate" wire:click="duplicate({{ $question->id }})">{{ __('Duplicate') }}</flux:menu.item>
                                    <flux:menu.item icon="tag" wire:click="editTags({{ $question->id }})">{{ __('Manage tags') }}</flux:menu.item>
                                    <flux:menu.item icon="magnifying-glass" :href="route('courses.questions.preview', ['course' => $course, 'question' => $question->id])" target="_blank">{{ __('Preview in a new tab') }}</flux:menu.item>
                                    <flux:menu.item icon="clock" wire:click="showHistory({{ $question->id }})">{{ __('History') }}</flux:menu.item>
                                    <flux:menu.item icon="trash" variant="danger" wire:click="delete({{ $question->id }})" wire:confirm="{{ __('Delete this question from the bank? Quizzes that use it keep it.') }}">{{ __('Delete') }}</flux:menu.item>
                                </flux:menu>
                            </flux:dropdown>
                        </td>
                        <td class="{{ $wide }}">@include('livewire.quizzes.authoring.partials.status-menu')</td>
                        <td class="{{ $wide }}">{{ __('v:number', ['number' => $question->latestVersion->number]) }}</td>
                        <td class="{{ $wide }}">{{ trans_choice('{0}Not used|{1}:count quiz|[2,*]:count quizzes', $question->quizzes_count) }}</td>
                        <td class="text-sm {{ $wide }}">@if ($question->last_used_at)<x-datetime :value="Illuminate\Support\Carbon::parse($question->last_used_at)" />@else{{ __('Never') }}@endif</td>
                        <td class="{{ $wide }}">{{ $question->creator->name ?? __('Unknown') }}<span class="block text-sm text-muted"><x-datetime :value="$question->created_at" /></span></td>
                        <td class="{{ $wide }}">{{ $question->latestVersion->creator->name ?? __('Unknown') }}<span class="block text-sm text-muted"><x-datetime :value="$question->updated_at" /></span></td>
                    </tr>
                @endforeach
            </x-table>

            <div class="mt-4">{{ $questions->links() }}</div>

            <div x-show="$wire.selected.length" x-cloak class="mt-4 rounded-md border border-line bg-sunk p-3">
                <form wire:submit="moveSelected" class="flex flex-wrap items-end gap-3">
                    <p class="w-full font-medium">{{ __('With selected:') }}</p>
                    <div class="w-full sm:w-72">
                        <flux:select wire:model="target" :label="__('Move to')">
                            <option value="">{{ __('Choose a category') }}</option>
                            @include('livewire.quizzes.authoring.partials.category-options')
                        </flux:select>
                    </div>
                    <flux:button type="submit">{{ __('Move') }}</flux:button>
                    <flux:button variant="danger" wire:click="deleteSelected" wire:confirm="{{ __('Delete the selected questions from the bank? Quizzes that use them keep them.') }}">{{ __('Delete') }}</flux:button>
                </form>
            </div>
        @endif
    </div>

    <flux:modal name="tags" class="w-full max-w-lg">
        <form wire:submit="saveTags" class="space-y-4">
            <flux:heading level="2" size="lg">{{ __('Manage tags') }}</flux:heading>
            <flux:input wire:model="tags" maxlength="1000" :label="__('Tags')" :description="__('Separate tags with commas.')" />
            @include('livewire.quizzes.authoring.partials.tag-offers')
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="history" class="w-full max-w-2xl">
        @if ($open)
            <div class="space-y-4">
                <flux:heading level="2" size="lg">{{ __('History of :question', ['question' => $open->latestVersion->name]) }}</flux:heading>
                <ul class="divide-y divide-line">
                    @foreach ($open->versions as $one)
                        <li class="py-3">
                            <p class="flex flex-wrap items-center gap-2">
                                <span class="font-semibold">{{ __('Version :number', ['number' => $one->number]) }}</span>
                                @if ($loop->first) <x-badge tone="info">{{ __('Latest') }}</x-badge> @endif
                                <span class="text-sm text-muted">{{ $one->creator->name ?? __('Unknown') }}, <x-datetime :value="$one->created_at" /></span>
                                <a href="{{ route('courses.questions.preview', ['course' => $course, 'question' => $open->id, 'version' => $one->number]) }}" target="_blank" class="text-sm text-accent-content hover:underline">{{ __('Preview version :number in a new tab', ['number' => $one->number]) }}</a>
                            </p>
                            <p class="text-sm wrap-anywhere">{{ $one->name }}. <span class="text-muted">{{ Str::limit(Str::squish($one->text), 160) }}</span></p>
                        </li>
                    @endforeach
                </ul>
            </div>
        @endif
    </flux:modal>

    @include('livewire.quizzes.authoring.partials.type-chooser')
</div>
