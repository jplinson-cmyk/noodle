{{--
    One entry as a card, in the list and alone.
    Expects $record, $set, $fields, $activity, $staff, $canContribute and $single. In the list, actions take the entry id.
--}}
@php
    $mine = $record->user_id === auth()->id();
    $change = $staff || ($mine && $canContribute && App\Records\Records::isChangeable($record, $set));
    $template = $single ? $set->single_template : $set->list_template;
@endphp
<x-card>
    <div class="mb-4 flex items-start gap-3">
        <x-avatar :user="$record->user" :size="40" />
        <div class="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1">
            <div class="min-w-0 grow basis-40">
                <p class="font-semibold wrap-anywhere text-ink">{{ $record->user->name }}</p>
                <p class="text-sm text-muted">
                    <x-datetime :value="$record->created_at" />
                    @if ($record->updated_at->gt($record->created_at))
                        <span aria-hidden="true">&middot;</span> {{ __('Changed') }} <x-datetime :value="$record->updated_at" />
                    @endif
                </p>
            </div>
            @if ($set->needs_approval && ! $record->is_approved)
                <x-badge tone="warning">{{ __('Waiting for approval') }}</x-badge>
            @endif
        </div>
        @if ($change || ! $single)
            <flux:dropdown position="bottom" align="end">
                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for the entry of :name', ['name' => $record->user->name])" />
                <flux:menu>
                    @unless ($single)
                        <flux:menu.item icon="eye" :href="route('records.entry', [$activity, $record->id])" wire:navigate>{{ __('Show more') }}</flux:menu.item>
                    @endunless
                    @if ($change)
                        <flux:menu.item icon="pencil" :href="route('records.edit', [$activity, $record->id])" wire:navigate>{{ __('Edit') }}</flux:menu.item>
                        @if ($staff && $set->needs_approval)
                            <flux:menu.item :icon="$record->is_approved ? 'x-circle' : 'check-circle'" wire:click="approve({{ $single ? '' : $record->id.', ' }}{{ $record->is_approved ? 'false' : 'true' }})">{{ $record->is_approved ? __('Undo approval') : __('Approve') }}</flux:menu.item>
                        @endif
                        <flux:menu.item icon="trash" variant="danger" wire:click="removeEntry({{ $single ? '' : $record->id }})" wire:confirm="{{ __('Delete this entry?') }}">{{ __('Delete') }}</flux:menu.item>
                    @endif
                </flux:menu>
            </flux:dropdown>
        @endif
    </div>

    @if ($template !== null)
        <div class="reading">{{ App\Records\Templates::render($template, $fields, $record) }}</div>
    @else
        <dl class="grid gap-x-6 gap-y-3 sm:grid-cols-[minmax(8rem,14rem)_1fr]">
            @foreach ($fields as $field)
                <div class="contents">
                    <dt class="font-semibold wrap-anywhere text-ink max-sm:-mb-2">{{ $field->name }}</dt>
                    <dd class="min-w-0">@include('livewire.records.value')</dd>
                </div>
            @endforeach
        </dl>
    @endif

    @if (! $single && $set->allows_comments)
        <p class="mt-4 text-sm">
            <a href="{{ route('records.entry', [$activity, $record->id]) }}#comments" wire:navigate class="text-accent-content underline-offset-4 hover:underline">{{ __('Comments (:count)', ['count' => $record->comments_count]) }}</a>
        </p>
    @endif
</x-card>
