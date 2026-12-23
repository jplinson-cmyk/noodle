<div>
    @include('livewire.activities.header', ['heading' => $showWaiting ? __('Not answered yet') : __('Responses')])

    <div class="mb-4 flex flex-wrap gap-2">
        @unless ($feedback->is_anonymous)
            <flux:button :href="route('feedback.responses', $activity)" wire:navigate :variant="$showWaiting ? 'outline' : 'filled'">{{ __('Responses') }}</flux:button>
            <flux:button :href="route('feedback.responses', ['activity' => $activity, 'waiting' => 1])" wire:navigate :variant="$showWaiting ? 'filled' : 'outline'">{{ __('Not answered yet') }}</flux:button>
        @endunless
        @if (! $showWaiting && $rows->isNotEmpty())
            <flux:button icon="arrow-down-tray" :href="route('feedback.export', $activity)">{{ __('Export to CSV') }}</flux:button>
        @endif
    </div>

    @if ($rows->isEmpty())
        <x-empty-state icon="inbox" :title="match (true) { $showWaiting => __('Everyone has answered'), $closed => __('With separate groups, only teachers can read anonymous answers.'), default => __('No answers yet') }" />
    @elseif ($showWaiting)
        <x-card>
            <ul class="space-y-3">
                @foreach ($rows as $student)
                    <li class="flex items-center gap-3" wire:key="student-{{ $student->id }}"><x-avatar :user="$student" /> {{ $student->name }}</li>
                @endforeach
            </ul>
        </x-card>
    @else
        <x-table :aria-label="__('Responses')">
            <x-slot:head>
                <th scope="col">{{ __('Response') }}</th>
                <th scope="col">{{ __('Date') }}</th>
                @foreach ($items as $item)
                    <th scope="col" class="min-w-40">{{ $item->label ?: Str::limit(Str::squish($item->prompt), 60) }}</th>
                @endforeach
            </x-slot:head>
            @foreach ($rows as $response)
                <tr wire:key="response-{{ $response->number }}">
                    <th scope="row" class="whitespace-nowrap"><a href="{{ route('feedback.response', [$activity, $response->number]) }}" wire:navigate class="text-accent-content hover:underline">{{ $response->displayName($rows->firstItem() + $loop->index) }}</a></th>
                    <td class="whitespace-nowrap">
                        @if ($response->user_id)
                            <x-datetime :value="$response->submitted_at" />
                        @else
                            {{ __('Not shown') }}
                        @endif
                    </td>
                    @foreach (App\Feedback\Responses::texts($response, $items) as $text)
                        <td>{{ $text === null ? '-' : Str::limit($text, 80) }}</td>
                    @endforeach
                </tr>
            @endforeach
        </x-table>
    @endif

    <flux:pagination :paginator="$rows" class="mt-4" />
</div>
