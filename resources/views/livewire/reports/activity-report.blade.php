<div class="space-y-4">
    @include('livewire.reports.header')

    @if ($groups->isNotEmpty())
        <div class="max-w-xs">@include('livewire.reports.group-menu')</div>
    @endif

    <x-table :aria-label="$title">
        <x-slot:head>
            <th scope="col">{{ __('Activity') }}</th>
            <th scope="col">{{ __('Views') }}</th>
            <th scope="col">{{ __('Last access') }}</th>
        </x-slot:head>
        @foreach ($sections as $section)
            @php($inside = $section->activities->flatMap(fn ($activity) => [$activity, ...($activity->subsection->activities ?? [])])->whereNotIn('type', ['label', 'subsection']))
            @continue ($inside->isEmpty())
            <tr wire:key="section-{{ $section->id }}"><th scope="colgroup" colspan="3" class="bg-sunk">{{ $section->title }}</th></tr>
            @foreach ($inside as $activity)
                @php($seen = $views->get($activity->id))
                <tr wire:key="activity-{{ $activity->id }}">
                    <th scope="row">
                        <a href="{{ route('activities.show', $activity) }}" wire:navigate class="inline-flex items-center gap-2 text-accent-content hover:underline">
                            <x-activity-icon :type="$activity->type" size="24" /> {{ $activity->title }}
                        </a>
                    </th>
                    <td>{{ $seen ? trans_choice('{1}:views by 1 person|[2,*]:views by :count people', $seen->people, ['views' => trans_choice('{1}1 view|[2,*]:count views', $seen->views)]) : '0' }}</td>
                    <td>
                        @if ($seen)
                            <x-datetime :value="Illuminate\Support\Facades\Date::parse($seen->last_at, 'UTC')" />
                        @else
                            -
                        @endif
                    </td>
                </tr>
            @endforeach
        @endforeach
    </x-table>

    <p class="text-sm text-muted">{{ __('Views older than about six months are removed.') }}</p>
</div>
