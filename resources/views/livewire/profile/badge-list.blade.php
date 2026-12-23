<div>
    <x-page-header
        :title="$course ? __('Badges') : __('Site badges')"
        :breadcrumbs="$course ? [['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Badges'), 'url' => null]] : [['label' => __('Site administration'), 'url' => route('admin.index')], ['label' => __('General'), 'url' => route('admin.index', ['tab' => 'general'])], ['label' => __('Site badges'), 'url' => null]]"
    >
        @if ($manages)
            <x-slot:actions>
                <flux:button variant="primary" :href="$course ? route('badges.create', $course) : route('badges.site.create')" wire:navigate>{{ __('Add a new badge') }}</flux:button>
            </x-slot:actions>
        @endif
    </x-page-header>
    @if ($course)<x-course-nav :course="$course" />@endif

    @if ($badges->isEmpty())
        <x-empty-state icon="trophy" :title="__('There are no badges here yet')" />
    @else
        <x-table :aria-label="__('Badges')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('How to earn it') }}</th>
                @if ($manages)
                    <th scope="col">{{ __('Status') }}</th>
                    <th scope="col">{{ __('Recipients') }}</th>
                @endif
                <th scope="col">{{ __('Yours') }}</th>
            </x-slot:head>
            @foreach ($badges as $badge)
                <tr wire:key="badge-{{ $badge->id }}">
                    <th scope="row" class="text-start font-normal">
                        <span class="flex items-center gap-3">
                            @include('livewire.profile.badge-image', ['badge' => $badge, 'class' => 'size-10'])
                            <span class="min-w-40">
                                @if ($manages)
                                    <a href="{{ route('badges.edit', $badge->id) }}" wire:navigate class="font-medium wrap-anywhere text-accent-content hover:underline">{{ $badge->name }}</a>
                                @else
                                    <span class="font-medium wrap-anywhere">{{ $badge->name }}</span>
                                @endif
                                <span class="block text-sm wrap-anywhere text-muted">{{ Str::limit($badge->description, 200) }}</span>
                            </span>
                        </span>
                    </th>
                    <td>@foreach (\App\Badges\Badges::criteriaText($badge, $titles) as $line)<p>{{ $line }}</p>@endforeach</td>
                    @if ($manages)
                        <td>
                            <x-badge :tone="['draft' => 'neutral', 'active' => 'success', 'inactive' => 'warning'][$badge->status]">{{ ['draft' => __('Not available yet'), 'active' => __('Available'), 'inactive' => __('Switched off')][$badge->status] }}</x-badge>
                        </td>
                        <td class="tabular-nums">{{ $badge->awards_count }}</td>
                    @endif
                    <td>@if ($held->has($badge->id))<a href="{{ route('badges.show', $held[$badge->id]) }}" wire:navigate class="text-accent-content hover:underline">{{ __('You have it') }}</a>@else <span class="text-muted">{{ __('Not yet') }}</span>@endif</td>
                </tr>
            @endforeach
        </x-table>
    @endif
</div>
