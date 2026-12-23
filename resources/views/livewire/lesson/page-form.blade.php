@php
    $signpost = in_array($type, App\Lesson\Pages::SIGNPOSTS, true);
    $textLabel = match ($type) { 'content' => __('Button text'), 'matching' => __('Question'), 'short_answer' => __('Answer'), 'numeric' => __('Number or range'), default => __('Answer') };
@endphp

<div>
    @include('livewire.activities.header', ['heading' => $pageId ? __('Edit page: :type', ['type' => $types[$type]]) : __('Add page: :type', ['type' => $types[$type]])])

    <form wire:submit="save" class="space-y-6">
        <flux:input wire:model="title" :label="__('Page title')" maxlength="200" required autofocus />

        @if ($signpost)
            <p class="text-muted">{{ match ($type) {
                'cluster' => __('Starts a group of questions. Students get one of them at random. Put an End of cluster after the last question.'),
                'end_of_cluster' => __('Closes a group of questions.'),
                default => __('Closes a branch. Students never see this page; they go where it leads.'),
            } }}</p>
        @else
            <x-markdown-editor wire:model="body" rows="8" :label="$isQuestion ? __('Question') : __('Page contents')" />
        @endif

        @if ($type === 'content')
            <flux:checkbox wire:model="in_menu" :label="__('Show this page in the lesson menu')" />
        @elseif ($type === 'choice')
            <flux:checkbox wire:model="allows_several" :label="__('More than one answer can be right')" :description="__('Students must choose every right answer and no wrong one.')" />
        @endif

        @if ($type === 'short_answer')
            <p class="text-sm text-muted">{{ __('Capital letters do not matter. Use * for any text, for example *whale*. The first answer that fits counts.') }}</p>
        @elseif ($type === 'numeric')
            <p class="text-sm text-muted">{{ __('Type a number like 4.5, or a range like 4:5. The first answer that fits counts.') }}</p>
        @endif

        <fieldset class="space-y-4">
            <legend class="mb-2 text-xl/6 font-bold">{{ $type === 'content' ? __('Buttons') : ($signpost || $type === 'essay' ? __('What comes next') : __('Answers')) }}</legend>
            @foreach ($answers as $i => $row)
                @php
                    $pair = $type === 'matching' && $i > 1;
                    $outcome = $type === 'matching' && $i < 2;
                    $number = $type === 'matching' ? $i - 1 : $i + 1;
                @endphp
                <x-card class="space-y-4" wire:key="row-{{ $row['id'] }}" role="group" :aria-label="$outcome ? ($i === 0 ? __('Right answer') : __('Wrong answer')) : __('Item :n', ['n' => $number])">
                    @if ($outcome)
                        <p class="font-bold">{{ $i === 0 ? __('After a right answer') : __('After a wrong answer') }}</p>
                    @elseif (! $signpost && $type !== 'essay')
                        <div class="flex items-start gap-2">
                            <div class="grid min-w-0 flex-1 gap-4 {{ $pair ? 'sm:grid-cols-2' : '' }}">
                                <flux:input wire:model="answers.{{ $i }}.text" maxlength="1000" :label="$textLabel.' '.$number" />
                                @if ($pair)
                                    <flux:input wire:model="answers.{{ $i }}.match" maxlength="300" :label="__('Belongs to')" />
                                @endif
                            </div>
                            @if ($limits)
                                <flux:button variant="ghost" icon="trash" class="mt-7" wire:click="removeRow({{ Js::from($row['id']) }})" :disabled="count($answers) <= $limits[0]" :aria-label="__('Remove :n', ['n' => $number])" />
                            @endif
                        </div>
                    @endif
                    @unless ($pair)
                        @if ($isQuestion && $type !== 'essay')
                            <flux:textarea wire:model="answers.{{ $i }}.feedback" rows="2" maxlength="5000" :label="__('Feedback')" />
                        @endif
                        <div class="grid gap-4 sm:grid-cols-2">
                            <flux:select wire:model="answers.{{ $i }}.jump" :label="__('Leads to')">
                                @foreach ($jumps as $value => $name)
                                    <option value="{{ $value }}">{{ $name }}</option>
                                @endforeach
                            </flux:select>
                            @if ($isQuestion)
                                <flux:input wire:model="answers.{{ $i }}.points" inputmode="decimal" :label="$type === 'essay' ? __('Most points') : __('Points (more than 0 means right)')" />
                            @endif
                        </div>
                    @endunless
                </x-card>
            @endforeach
            <flux:error name="answers" :deep="false" />
            @if ($limits && count($answers) < $limits[1])
                <flux:button icon="plus" wire:click="addRow">{{ match ($type) { 'content' => __('Add button'), 'matching' => __('Add pair'), default => __('Add answer') } }}</flux:button>
            @endif
        </fieldset>

        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save page') }}</flux:button>
            <flux:button :href="route('lesson.pages', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
