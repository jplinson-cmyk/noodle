{{-- The five phases side by side, the current one marked, each with its tasks. Expects $workshop, $tasks and $runsAll. --}}
@use('App\Enums\WorkshopPhase')
@php
    $states = [
        'done' => ['check-circle', 'text-success', __('Done:')],
        'todo' => ['clock', 'text-muted', __('To do:')],
        'missed' => ['x-circle', 'text-danger', __('Not done:')],
        'info' => ['information-circle', 'text-info', ''],
    ];
    $explain = [
        'setup' => __('Students cannot hand in or assess work while you set up.'),
        'submission' => __('Students can hand in their work.'),
        'assessment' => __('Students can assess the work allocated to them, and can no longer change their own.'),
        'evaluation' => __('Students can no longer change their assessments. You can calculate and correct the grades.'),
        'closed' => __('The final grades go to the gradebook and students see them.'),
    ];
@endphp

<ol class="grid gap-3 md:grid-cols-5" aria-label="{{ __('Workshop phases') }}">
    @foreach (WorkshopPhase::cases() as $step)
        @php($current = $workshop->phase === $step)
        @php($to = $current ? (WorkshopPhase::cases()[$loop->iteration] ?? null) : $step)
        <li wire:key="phase-{{ $step->value }}" @if ($current) aria-current="step" @endif @class([
            'flex flex-col gap-3 rounded-md border p-3 text-sm',
            'border-accent bg-surface ring-1 ring-accent' => $current,
            'border-line bg-sunk' => ! $current,
        ])>
            <div>
                <h3 class="text-base font-bold text-ink">{{ $step->label() }}</h3>
                @if ($current)
                    <x-badge tone="info" class="mt-1">{{ __('Current phase') }}</x-badge>
                @endif
            </div>

            @if ($tasks[$step->value])
                <ul class="space-y-2">
                    @foreach ($tasks[$step->value] as $task)
                        @php([$icon, $colour, $word] = $states[$task['state']])
                        <li class="flex gap-2">
                            <flux:icon :name="$icon" variant="micro" class="mt-0.5 shrink-0 {{ $colour }}" aria-hidden="true" />
                            <div class="min-w-0 wrap-anywhere">
                                @if ($word)
                                    <span class="sr-only">{{ $word }}</span>
                                @endif
                                @if ($task['url'] ?? null)
                                    <a href="{{ $task['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ $task['label'] }}</a>
                                @else
                                    {{ $task['label'] }}
                                @endif
                                @if ($task['detail'] ?? null)
                                    <span class="block text-muted">{{ $task['detail'] }}</span>
                                @endif
                            </div>
                        </li>
                    @endforeach
                </ul>
            @endif

            @if ($runsAll && $to)
                <flux:button size="sm" :variant="$current ? 'primary' : 'outline'" class="mt-auto h-auto! py-1.5 whitespace-normal!" wire:click="changePhase('{{ $to->value }}')"
                    wire:confirm="{{ __('Switch to: :phase?', ['phase' => $to->label()]).' '.$explain[$to->value].($workshop->phase === WorkshopPhase::Closed ? ' '.__('Grades are hidden from students again.') : '') }}"
                    :aria-label="$current ? __('Switch to the next phase: :phase', ['phase' => $to->label()]) : __('Switch to this phase: :phase', ['phase' => $to->label()])">{{ $current ? __('Switch to the next phase') : __('Switch to this phase') }}</flux:button>
            @endif
        </li>
    @endforeach
</ol>
