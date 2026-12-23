<div class="space-y-6">
    <x-page-header
        :title="__('Attempts')"
        :breadcrumbs="[
            ['label' => $activity->course->code, 'url' => route('courses.show', $activity->course)],
            ['label' => $activity->title, 'url' => route('activities.show', $activity)],
            ['label' => __('Attempts'), 'url' => null],
        ]"
    />

    <flux:select wire:model.live="status" :label="__('Show')" class="max-w-xs">
        <option value="">{{ __('All attempts') }}</option>
        @foreach ($statuses as $value => $label)
            <option value="{{ $value }}">{{ __($label) }}</option>
        @endforeach
    </flux:select>

    @if ($attempts->isEmpty())
        <x-empty-state icon="clipboard-document-list" :title="$status ? __('No attempts match') : __('No attempts yet')">
            {{ $status ? __('Choose another filter to see more.') : __('Attempts appear here when students start the quiz.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Quiz attempts')">
            <x-slot:head>
                <th scope="col">{{ __('Student') }}</th>
                <th scope="col">{{ __('Attempt') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col">{{ __('Started') }}</th>
                <th scope="col">{{ __('Finished') }}</th>
                <th scope="col">{{ __('Points') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($attempts as $attempt)
                <tr wire:key="attempt-{{ $attempt->id }}">
                    <th scope="row">{{ $attempt->user->name }}</th>
                    <td>{{ $attempt->number }}</td>
                    <td>
                        <x-badge :tone="['submitted' => 'warning', 'graded' => 'success'][$attempt->status->value] ?? 'neutral'">{{ __($statuses[$attempt->status->value]) }}</x-badge>
                    </td>
                    <td><x-datetime :value="$attempt->started_at" /></td>
                    <td><x-datetime :value="$attempt->submitted_at" /></td>
                    <td>
                        @if ($attempt->status->value === 'graded')
                            {{ __(':points of :max', ['points' => round((float) $attempt->answers_sum_points, 2), 'max' => round((float) $attempt->answers_sum_max_points, 2)]) }}
                        @else
                            &ndash;
                        @endif
                    </td>
                    <td>
                        @if ($attempt->user_id !== auth()->id())
                            <flux:link :href="route('quizzes.mark', $attempt)" wire:navigate :aria-label="__('Open attempt :n by :name', ['n' => $attempt->number, 'name' => $attempt->user->name])">
                                {{ $attempt->status->value === 'submitted' ? __('Mark') : __('Open') }}
                            </flux:link>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>

        {{ $attempts->links() }}
    @endif
</div>
