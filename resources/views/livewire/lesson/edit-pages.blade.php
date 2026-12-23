<div>
    @include('livewire.activities.header', ['heading' => __('Edit pages')])

    @if ($attempted)
        <x-alert tone="warning" class="mb-4">{{ __('Students have already taken this lesson. Scores they have do not change when you edit pages.') }}</x-alert>
    @endif

    <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
        @include('livewire.lesson.add-page', ['after' => null, 'label' => __('Add a page at the start')])
        @if ($pages->isNotEmpty())
            <x-toggle :label="__('Show page contents')" wire:model.live="expanded" />
        @endif
    </div>

    @if ($pages->isEmpty())
        <x-empty-state icon="map" :title="__('No pages yet')">{{ __('Start with a content page or a question.') }}</x-empty-state>
    @endif

    <ol class="space-y-2">
        @foreach ($pages as $page)
            <li wire:key="page-{{ $page->id }}" id="page-{{ $page->id }}">
                <x-card class="space-y-4">
                    <div class="flex flex-wrap items-start gap-3">
                        <div class="min-w-0 flex-1 basis-60">
                            <h3 class="text-xl/6 font-bold wrap-anywhere">{{ $page->title }}</h3>
                            <p class="mt-1 text-sm text-muted">{{ $types[$page->type] ?? $page->type }}</p>
                        </div>
                        <div class="flex gap-1">
                            <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="move({{ $page->id }}, -1)" :aria-disabled="$loop->first ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move :title up', ['title' => $page->title])" />
                            <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="move({{ $page->id }}, 1)" :aria-disabled="$loop->last ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move :title down', ['title' => $page->title])" />
                            <flux:button size="sm" variant="ghost" icon="pencil" :href="route('lesson.pages.edit', [$activity, $page->id])" wire:navigate :aria-label="__('Edit :title', ['title' => $page->title])" />
                            <flux:button size="sm" variant="ghost" icon="document-duplicate" wire:click="duplicate({{ $page->id }})" :aria-label="__('Copy :title', ['title' => $page->title])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $page->id }})" wire:confirm="{{ __('Delete this page? Jumps to it will lead to the next page instead.') }}" :aria-label="__('Delete :title', ['title' => $page->title])" />
                        </div>
                    </div>
                    @if ($expanded && $page->body)
                        <x-markdown :text="$page->body" />
                    @endif
                    <ul class="space-y-1 text-sm">
                        @foreach ($page->answers as $answer)
                            <li class="flex flex-wrap gap-x-2">
                                @if ($page->type === 'matching')
                                    <span class="wrap-anywhere">{{ match ($loop->index) { 0 => __('Right answer'), 1 => __('Wrong answer'), default => $answer['text'].' = '.$answer['match'] } }}</span>
                                @elseif ($answer['text'] !== '')
                                    <span class="wrap-anywhere">{{ $answer['text'] }}</span>
                                @endif
                                @if ($page->type !== 'matching' || $loop->index < 2)
                                    <span class="text-muted">{{ __('leads to: :page', ['page' => $jumps[$answer['jump']] ?? __('Next page')]) }}</span>
                                    @if ($page->isQuestion())
                                        <span class="text-muted">{{ trans_choice(':count point|:count points', (float) $answer['points']) }}</span>
                                    @endif
                                @endif
                            </li>
                        @endforeach
                    </ul>
                </x-card>
                <div class="mt-2">@include('livewire.lesson.add-page', ['after' => $page->id, 'label' => __('Add a page after :title', ['title' => $page->title])])</div>
            </li>
        @endforeach
    </ol>
</div>
