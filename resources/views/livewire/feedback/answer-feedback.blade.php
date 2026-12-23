<div>
    @include('livewire.activities.header', ['heading' => $preview ? __('Preview') : null])

    @if ($finished)
        <x-card class="space-y-4">
            <x-alert tone="success">{{ __('Your answers were sent.') }}</x-alert>
            @if ($feedback->completion_message)
                <x-markdown :text="$feedback->completion_message" />
            @endif
            <div class="flex flex-wrap gap-2">
                <flux:button variant="primary" :href="$feedback->next_url ?? route('courses.show', $activity->course)">{{ __('Continue') }}</flux:button>
                @if ($feedback->shows_analysis)
                    <flux:button :href="route('feedback.analysis', $activity)" wire:navigate>{{ __('See the results') }}</flux:button>
                @endif
            </div>
        </x-card>
    @else
        <x-card>
            <form wire:submit="{{ $page < $pageCount - 1 ? 'nextPage' : 'send' }}" class="space-y-8">
                <p class="text-sm text-muted">
                    {{ $anonymous ? __('Answers are anonymous. Nobody sees who wrote them.') : __('Your name is recorded and shown with your answers.') }}
                    @if ($items->contains('is_required', true))
                        <span class="required-mark" aria-hidden="true"></span> {{ __('means you must answer.') }}
                    @endif
                </p>

                @if ($pageCount > 1)
                    <x-progress :value="100 * ($page + 1) / $pageCount" :label="__('Page :n of :all', ['n' => $page + 1, 'all' => $pageCount])" />
                @endif

                @error('answers')
                    <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
                @enderror

                @foreach ($items as $item)
                    <div wire:key="item-{{ $item->id }}">
                        @include('livewire.feedback.item', ['number' => $numbers[$item->id] ?? null, 'live' => true])
                    </div>
                @endforeach

                <div class="flex flex-wrap gap-2">
                    @if ($page > 0)
                        <flux:button wire:click="previousPage">{{ __('Previous page') }}</flux:button>
                    @endif
                    @if ($page < $pageCount - 1)
                        <flux:button type="submit" variant="primary">{{ __('Next page') }}</flux:button>
                    @elseif (! $preview)
                        <flux:button type="submit" variant="primary">{{ __('Submit your answers') }}</flux:button>
                    @endif
                    <flux:button variant="ghost" :href="route('activities.show', $activity)" wire:navigate>{{ $preview ? __('Close preview') : __('Cancel') }}</flux:button>
                </div>
            </form>
        </x-card>
    @endif
</div>
