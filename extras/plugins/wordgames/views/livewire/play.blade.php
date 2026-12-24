@use('App\Grades\GradeBook')

<section class="space-y-6" aria-label="{{ __('Word game') }}" x-data x-on:wordgames-turn="$nextTick(() => $el.querySelector('[data-turn]')?.focus())">
    @if ($staff)
        <dl class="flex flex-wrap gap-x-10 gap-y-2">
            <div><dt class="text-sm text-muted">{{ __('Game') }}</dt><dd class="text-xl/6 font-bold">{{ $game->game->label() }}</dd></div>
            <div><dt class="text-sm text-muted">{{ __('Words in the list') }}</dt><dd class="text-xl/6 font-bold">{{ $words }}</dd></div>
            <div><dt class="text-sm text-muted">{{ __('Students who finished a game') }}</dt><dd class="text-xl/6 font-bold">{{ $players }}</dd></div>
        </dl>
    @endif

    @if ($stopped)
        <x-alert>{{ __('You cannot play here now. What you did in your last round is kept.') }}</x-alert>
    @endif

    @if ($round)
        <x-card class="space-y-5" wire:key="round-{{ $playId }}">
            @include("wordgames::livewire.{$round['game']}")
        </x-card>
        @if ($tries)
            <flux:button wire:click="start">{{ __('Start over with other words') }}</flux:button>
            <flux:error name="start" />
        @endif
    @elseif ($results)
        @php $right = count(array_filter(array_column($results, 'right'))); @endphp
        <x-card class="space-y-4" wire:key="results">
            <h2 data-turn tabindex="-1" class="text-2xl/7 font-bold">{{ $right === count($results) ? __('Well done, every word is right!') : __('This round is over') }}</h2>
            <p class="text-xl/6 font-bold">{{ __('Score: :percent', ['percent' => GradeBook::percent($score)]) }}</p>
            <p>{{ trans_choice('{0} None of the :all words was right.|{1} One of the :all words was right.|[2,*] :count of the :all words were right.', $right, ['all' => count($results)]) }}</p>
            <ul class="divide-y divide-line">
                @foreach ($results as $result)
                    <li class="flex items-start gap-3 py-3">
                        @if ($result['right'])
                            <flux:icon.check-circle variant="mini" class="mt-0.5 shrink-0 text-success-strong" aria-hidden="true" />
                        @else
                            <flux:icon.x-circle variant="mini" class="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
                        @endif
                        <div class="min-w-0 wrap-anywhere">
                            <p class="font-bold">{{ $result['word'] }}<span class="sr-only">: {{ $result['right'] ? __('right') : __('not right') }}</span></p>
                            <p class="text-muted">{{ $result['clue'] }}</p>
                        </div>
                    </li>
                @endforeach
            </ul>
        </x-card>
    @elseif ($words > 0)
        <div class="space-y-1">
            <h2 class="text-2xl/7 font-bold">{{ $game->game->label() }}</h2>
            <p>{{ $game->game->help() }}</p>
        </div>
    @else
        <x-empty-state icon="light-bulb" :title="__('This game has no words yet')">
            @can('update', $activity)
                <x-slot:actions><flux:button variant="primary" :href="route('activities.edit', $activity)" wire:navigate>{{ __('Add words') }}</flux:button></x-slot:actions>
            @else
                {{ __('Your teacher still has to add them.') }}
            @endcan
        </x-empty-state>
    @endif

    @unless ($round)
        @if ($mayStart)
            <div class="space-y-2">
                <flux:button variant="primary" wire:click="start">
                    {{ $tries ? __('Try the game') : ($own->isEmpty() ? __('Start the game') : __('Play again')) }}
                </flux:button>
                @if ($tries)
                    <p class="text-sm text-muted">{{ __('Your own rounds are not saved, and nobody sees them.') }}</p>
                @elseif ($left)
                    <p class="text-sm text-muted">{{ trans_choice('You can play :count more round.|You can play :count more rounds.', $left) }}</p>
                @endif
            </div>
        @elseif ($left === 0)
            <x-alert>{{ __('You have played all your rounds.') }}</x-alert>
        @endif
        <flux:error name="start" />

        @if ($own->isNotEmpty())
            <div class="space-y-3">
                <h2 class="text-xl/6 font-bold">{{ __('Your last rounds') }}</h2>
                <p>{{ $game->is_practice ? __('Your best score: :percent', ['percent' => GradeBook::percent((float) $best)]) : __('Your best score: :percent. This one counts.', ['percent' => GradeBook::percent((float) $best)]) }}</p>
                <x-table :aria-label="__('Your last rounds')">
                    <x-slot:head>
                        <th scope="col">{{ __('Finished') }}</th>
                        <th scope="col">{{ __('Score') }}</th>
                    </x-slot:head>
                    @foreach ($own as $play)
                        <tr wire:key="play-{{ $play->id }}">
                            <th scope="row"><x-datetime :value="$play->finished_at" /></th>
                            <td class="tabular-nums">{{ GradeBook::percent((float) $play->score) }}</td>
                        </tr>
                    @endforeach
                </x-table>
            </div>
        @endif
    @endunless
</section>
