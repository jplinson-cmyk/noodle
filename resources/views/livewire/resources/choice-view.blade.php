@php $across = $choice->layout === 'horizontal' ? 'flex flex-wrap items-center gap-x-8 gap-y-3' : 'space-y-3'; @endphp

<div class="space-y-6">
    @if ($staff)
        <p>
            <a href="{{ route('choices.responses', $activity) }}" wire:navigate class="text-accent-content underline-offset-4 hover:underline">{{ trans_choice('{0} No responses yet|{1} View 1 response|[2,*] View :count responses', $responses) }}</a>
        </p>
    @endif

    @if ($answered && ! $canAnswer)
        <x-alert tone="success">{{ __('Your selection: :options', ['options' => $selection->implode(', ')]) }}</x-alert>
    @endif

    @if ($canAnswer || ! $answered)
        <form wire:submit="savePick" class="space-y-4">
            @if ($choice->multiple)
                <flux:checkbox.group wire:model="picked" :label="__('Pick one or more')">
                    <div class="{{ $across }}">
                        @foreach ($options as $option)
                            <flux:checkbox :value="(string) $option->id" :disabled="! $canAnswer || in_array($option->id, $full)"
                                :label="in_array($option->id, $full) ? __(':option (full)', ['option' => $option->text]) : $option->text" />
                        @endforeach
                    </div>
                </flux:checkbox.group>
            @else
                <flux:radio.group wire:model="picked" :label="__('Pick one')">
                    <div class="{{ $across }}">
                        @foreach ($options as $option)
                            <flux:radio :value="(string) $option->id" :disabled="! $canAnswer || in_array($option->id, $full)"
                                :label="in_array($option->id, $full) ? __(':option (full)', ['option' => $option->text]) : $option->text" />
                        @endforeach
                    </div>
                </flux:radio.group>
            @endif

            @if ($canAnswer)
                <div class="flex flex-wrap items-center gap-2">
                    <flux:button type="submit" variant="primary">{{ __('Save my choice') }}</flux:button>
                    @if ($answered)
                        <flux:modal.trigger name="remove-choice"><flux:button variant="ghost">{{ __('Remove my choice') }}</flux:button></flux:modal.trigger>
                    @endif
                </div>
            @endif
        </form>
    @endif

    @if ($canAnswer)
        <flux:modal name="remove-choice" class="max-w-md" :aria-label="__('Remove your choice?')">
            <h2 class="pe-8 text-xl font-bold">{{ __('Remove your choice?') }}</h2>
            <p class="my-4">{{ __('You can pick again while this choice is open.') }}</p>
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button variant="danger" wire:click="removePick">{{ __('Remove') }}</flux:button>
            </div>
        </flux:modal>
    @endif

    <p role="status" class="text-sm text-muted">
        @if ($answered && $canAnswer)
            {{ __('Saved: :options. You can change it while this choice is open.', ['options' => $selection->implode(', ')]) }}
        @elseif ($learner && ! $answered && ! $canAnswer)
            {{ __('You did not answer.') }}
        @endif
    </p>

    @if ($results)
        <section aria-labelledby="choice-results" class="space-y-3">
            <h2 id="choice-results" class="text-xl font-bold">{{ __('Results') }}</h2>
            <p class="text-muted">{{ trans_choice('{0} Nobody has answered yet.|{1} One person has answered.|[2,*] :count people have answered.', $results['people']) }}</p>

            <x-table :aria-label="__('Results')">
                <x-slot:head>
                    <th scope="col">{{ __('Option') }}</th>
                    <th scope="col">{{ __('Responses') }}</th>
                    <th scope="col">{{ __('Share') }}</th>
                    @if ($choice->show_names)
                        <th scope="col">{{ __('People') }}</th>
                    @endif
                </x-slot:head>
                @foreach ($results['rows'] as $row)
                    <tr>
                        <th scope="row" class="wrap-anywhere">{{ $row['text'] }}</th>
                        <td class="tabular-nums">{{ $row['count'] }}</td>
                        <td class="min-w-32">
                            <span class="tabular-nums">{{ $row['percent'] }}%</span>
                            <div class="strand mt-1 h-2!" aria-hidden="true"><div class="strand-done" style="width: {{ $row['percent'] }}%"></div></div>
                        </td>
                        @if ($choice->show_names)
                            <td class="wrap-anywhere">{{ implode(', ', $row['names']) }}</td>
                        @endif
                    </tr>
                @endforeach
                @if ($missing !== null)
                    <tr>
                        <th scope="row">{{ __('Not answered yet') }}</th>
                        <td class="tabular-nums">{{ $missing->count() }}</td>
                        <td></td>
                        @if ($choice->show_names)
                            <td class="wrap-anywhere">{{ $missing->pluck('name')->implode(', ') }}</td>
                        @endif
                    </tr>
                @endif
            </x-table>
        </section>
    @elseif ($learner && $choice->publish === 'closed')
        <p class="text-muted">{{ __('The results are shown after this choice closes.') }}</p>
    @endif
</div>
