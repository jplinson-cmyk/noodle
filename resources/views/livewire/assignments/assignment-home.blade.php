<div class="space-y-6">
    <x-file-list :files="$extraFiles" />

    @if ($summary)
        @include('livewire.assignments.staff-summary')
    @endif

    @if ($learns)
        @include('livewire.assignments.student-work')
    @endif
</div>
