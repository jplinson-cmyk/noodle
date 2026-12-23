<div class="space-y-4">
    @include('livewire.grades.partials.header')
    @include('livewire.grades.partials.menu')

    <div class="flex flex-wrap items-end gap-3">
        @include('livewire.grades.partials.group')
        <flux:select wire:model.live="student" :label="__('Student')" class="max-w-xs">
            <option value="">{{ __('Choose a student') }}</option>
            <option value="all">{{ __('All students') }}</option>
            @foreach ($everyone as $person)
                <option value="{{ $person->id }}">{{ $person->name }}</option>
            @endforeach
        </flux:select>
        <x-toggle wire:model.live="as_student" :label="__('View as the student')" class="py-2" />
    </div>

    @if ($students === null)
        <x-empty-state icon="user" :title="__('Choose a student')">
            {{ __('Pick somebody above to see their grades, or choose all students.') }}
        </x-empty-state>
    @elseif ($reports->isEmpty())
        <x-empty-state icon="users" :title="__('No students here')" />
    @endif

    @foreach ($reports as $report)
        <section wire:key="report-{{ $report['student']->id }}" aria-labelledby="student-{{ $report['student']->id }}" class="space-y-3">
            <h3 id="student-{{ $report['student']->id }}" class="flex items-center gap-3 text-xl font-bold">
                <x-avatar :user="$report['student']" />
                {{ $report['student']->name }}
            </h3>
            @include('livewire.grades.partials.report', $report + ['staff' => ! $as_student, 'openIds' => null])
        </section>
    @endforeach

    @if ($student === 'all' && $students)
        <flux:pagination :paginator="$students" />
    @elseif ($previous || $next)
        <x-sticky-footer>
            @if ($previous)
                <flux:button wire:click="$set('student', '{{ $previous }}')" icon="chevron-left">{{ $everyone->find($previous)->name }}</flux:button>
            @endif
            @if ($next)
                <flux:button wire:click="$set('student', '{{ $next }}')" icon:trailing="chevron-right" class="ms-auto">{{ $everyone->find($next)->name }}</flux:button>
            @endif
        </x-sticky-footer>
    @endif
</div>
