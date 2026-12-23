<section class="space-y-6" aria-label="{{ __('Lesson') }}">
    @if ($staff)
        <dl class="flex flex-wrap gap-x-10 gap-y-2">
            <div><dt class="text-sm text-muted">{{ __('Pages') }}</dt><dd class="text-xl/6 font-bold">{{ $pages }}</dd></div>
            <div><dt class="text-sm text-muted">{{ __('Finished attempts') }}</dt><dd class="text-xl/6 font-bold">{{ $attemptCount }}</dd></div>
        </dl>
    @endif

    @if ($lesson->time_limit_minutes)
        <p>{{ trans_choice('You have :count minute from the moment you start.|You have :count minutes from the moment you start.', $lesson->time_limit_minutes) }}</p>
    @endif

    @if ($current)
        <x-card class="space-y-4">
            <p>{{ __('You are in the middle of this lesson. Go on where you stopped?') }}</p>
            <div class="flex flex-wrap gap-2">
                <flux:button variant="primary" :href="route('lesson.play', $activity)" wire:navigate>{{ __('Yes, go on') }}</flux:button>
                <flux:button wire:click="restart">{{ __('No, go to the first page') }}</flux:button>
            </div>
        </x-card>
    @elseif ($mayStart)
        <form wire:submit="start" class="max-w-md space-y-4">
            @if ($needsPassword)
                <flux:input wire:model="password" type="password" autocomplete="off" viewable :label="__('This lesson needs a password')" />
            @endif
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ $staff ? __('Preview') : ($attempts->isEmpty() ? __('Start the lesson') : __('Take the lesson again')) }}</flux:button>
                @can('update', $activity)
                    <flux:button :href="route('lesson.pages', $activity)" wire:navigate>{{ __('Edit pages') }}</flux:button>
                @endcan
            </div>
            <flux:error name="start" />
        </form>
    @elseif ($pages === 0)
        <x-empty-state icon="map" :title="__('This lesson has no pages yet')">
            @can('update', $activity)
                <x-slot:actions><flux:button variant="primary" :href="route('lesson.pages', $activity)" wire:navigate>{{ __('Add pages') }}</flux:button></x-slot:actions>
            @endcan
        </x-empty-state>
    @elseif ($attempts->isNotEmpty() && ! $lesson->allows_retakes)
        <x-alert>{{ __('You have finished this lesson. It can be taken once.') }}</x-alert>
    @endif

    @if ($attempts->isNotEmpty())
        <x-table :aria-label="__('Your attempts')">
            <x-slot:head>
                <th scope="col">{{ __('Attempt') }}</th>
                <th scope="col">{{ __('Finished') }}</th>
                <th scope="col">{{ __('Score') }}</th>
                @if ($lesson->allows_review)
                    <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
                @endif
            </x-slot:head>
            @foreach ($attempts as $attempt)
                <tr wire:key="attempt-{{ $attempt->id }}">
                    <th scope="row">{{ $loop->iteration }}</th>
                    <td><x-datetime :value="$attempt->finished_at" /></td>
                    <td>{{ ! $showsScore ? __('Not released yet') : ($attempt->percent === null ? '-' : App\Grades\GradeBook::percent((float) $attempt->percent)) }}</td>
                    @if ($lesson->allows_review)
                        <td><a href="{{ route('lesson.attempt', [$activity, $attempt->id]) }}" wire:navigate class="text-accent-content hover:underline">{{ __('Look back') }}<span class="sr-only"> {{ __('at attempt :n', ['n' => $loop->iteration]) }}</span></a></td>
                    @endif
                </tr>
            @endforeach
        </x-table>
    @endif
</section>
