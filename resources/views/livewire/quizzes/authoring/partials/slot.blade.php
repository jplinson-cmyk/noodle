{{-- One row of the edit questions page. slot: with number and used. --}}
@php
    $version = $slot->currentVersion();
    $name = $slot->isRandom() ? __('Random (:category)', ['category' => $slot->randomCategory->name]) : $version->name;
    $spoken = $slot->number ? __('question :n', ['n' => $slot->number]) : $name;
    $isFirst = $slot->position === 1;
    $edit = $slot->isRandom() ? null : route('courses.questions.edit', ['course' => $activity->course, 'question' => $slot->question_id, 'quiz' => $activity->id]);
    // A break sits between two questions of one section, so the first of a section always starts a page.
    $canBreak = $mine->first()->id !== $slot->id;
    $breaksHere = $onPage->first()->id === $slot->id;
@endphp
<li wire:key="slot-{{ $slot->id }}" wire:sort:item="{{ $slot->id }}" class="rounded-md border border-line bg-surface">
    @if ($canBreak)
        <div class="flex justify-center border-b border-dashed border-line">
            <button type="button" id="break-{{ $slot->id }}" wire:click="changeBreak({{ $slot->id }})" class="min-h-6 px-2 text-xs text-muted hover:text-ink hover:underline">
                {{ $breaksHere ? __('Remove page break') : __('Add page break') }}<span class="sr-only"> {{ __('above :question', ['question' => $spoken]) }}</span>
            </button>
        </div>
    @endif
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2">
        @if ($selecting)
            <input type="checkbox" value="{{ $slot->id }}" wire:model="selected" class="size-4 accent-(--color-accent)" aria-label="{{ __('Select :question', ['question' => $spoken]) }}">
        @endif
        <span data-slot-handle class="hidden cursor-grab text-muted sm:inline-flex" title="{{ __('Drag to move') }}"><flux:icon.arrows-up-down variant="mini" aria-hidden="true" /></span>
        <span class="min-w-7 rounded-sm bg-sunk-strong px-2 py-1 text-center text-sm font-semibold">
            @if ($slot->number){{ $slot->number }}@else<span aria-hidden="true">i</span><span class="sr-only">{{ __('Information') }}</span>@endif
        </span>
        <flux:icon :name="$slot->isRandom() ? 'arrow-path-rounded-square' : $version->type->icon()" variant="mini" class="shrink-0 text-muted" aria-hidden="true" />

        <div class="min-w-40 flex-1 wrap-anywhere">
            @if ($slot->isRandom())
                <span class="font-medium">{{ $name }}</span>
                <span class="block text-sm text-muted">
                    {{ $slot->random_subcategories ? __('Subcategories included.') : __('Subcategories not included.') }}
                    @if ($slot->random_tags) {{ __('Tags: :tags.', ['tags' => implode(', ', $slot->random_tags)]) }} @endif
                    <a href="{{ route('courses.questions', ['course' => $activity->course, 'category' => $slot->random_category_id]) }}" wire:navigate class="text-accent-content hover:underline">{{ __('See the questions') }}</a>
                </span>
            @else
                <a href="{{ $edit }}" wire:navigate class="font-medium text-accent-content hover:underline">{{ $name }}</a>
                <span class="block text-sm text-muted">
                    <span class="sr-only">{{ $version->type->label() }}.</span>
                    {{ Str::limit(Str::squish($version->text), 120) }}
                    @if ($slot->question->status === 'draft') <x-badge tone="warning">{{ __('Draft') }}</x-badge> @endif
                    @if ($slot->question->trashed()) <x-badge tone="warning">{{ __('Deleted from the bank') }}</x-badge> @endif
                </span>
            @endif
        </div>

        @unless ($slot->isRandom())
            <select class="{{ $menu }} text-sm" wire:change="useVersion({{ $slot->id }}, $event.target.value)" aria-label="{{ __('Version of :question', ['question' => $spoken]) }}">
                <option value="" @selected($slot->version === null)>{{ __('Always latest') }}</option>
                @foreach ($slot->question->versions as $one)
                    <option value="{{ $one->number }}" @selected($slot->version === $one->number)>{{ $loop->first ? __('v:number (latest)', ['number' => $one->number]) : __('v:number', ['number' => $one->number]) }}</option>
                @endforeach
            </select>
        @endunless

        @if ($slot->number)
            <div>
                <input type="text" inputmode="decimal" value="{{ $slot->mark }}" wire:change="saveMark({{ $slot->id }}, $event.target.value)" class="{{ $menu }} w-20 text-end" aria-label="{{ __('Mark for :question', ['question' => $spoken]) }}">
            </div>
        @endif

        <div class="flex items-center">
            <flux:button size="sm" variant="ghost" icon="arrow-up" id="up-{{ $slot->id }}" wire:click="move({{ $slot->id }}, -1)" :aria-disabled="$isFirst ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move :question up', ['question' => $spoken])" />
            <flux:button size="sm" variant="ghost" icon="arrow-down" id="down-{{ $slot->id }}" wire:click="move({{ $slot->id }}, 1)" :aria-disabled="$slot->position === $allSlots->count() ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move :question down', ['question' => $spoken])" />
            <flux:dropdown position="bottom" align="end">
                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :question', ['question' => $spoken])" />
                <flux:menu>
                    @if ($slot->isRandom())
                        <flux:menu.item icon="pencil-square" wire:click="editRandom({{ $slot->id }})">{{ __('Edit random question') }}</flux:menu.item>
                    @else
                        <flux:menu.item icon="pencil-square" :href="$edit" wire:navigate>{{ __('Edit question') }}</flux:menu.item>
                        <flux:menu.item icon="magnifying-glass" :href="route('courses.questions.preview', ['course' => $activity->course, 'question' => $slot->question_id])" target="_blank">{{ __('Preview in a new tab') }}</flux:menu.item>
                    @endif
                    @if ($slot->used)
                        <flux:menu.item icon="arrow-path" wire:click="remark({{ $slot->id }})" wire:confirm="{{ __('Apply the current right answer to every attempt at this question in this quiz, and work out the scores again?') }}">{{ __('Re-mark attempts') }}</flux:menu.item>
                    @endif
                </flux:menu>
            </flux:dropdown>
            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $slot->id }})" wire:confirm="{{ __('Remove this question from the quiz? It stays in the question bank.') }}" :aria-label="__('Delete :question', ['question' => $spoken])" />
        </div>
        <flux:error :name="'mark.'.$slot->id" class="w-full" />
    </div>
</li>
