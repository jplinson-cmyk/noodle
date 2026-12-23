{{-- Needs $person and $attempt (null when this person has none). --}}
<th scope="row">
    <span class="flex items-center gap-3">
        <x-avatar :user="$person" />
        <span>
            <span class="block">{{ $person->name }}</span>
            @if ($attempt)
                <a href="{{ route('quizzes.review', $attempt) }}" wire:navigate class="text-sm font-normal text-accent-content hover:underline">{{ __('Review attempt :number', ['number' => $attempt->number]) }}<span class="sr-only"> {{ __('of :name', ['name' => $person->name]) }}</span></a>
            @endif
        </span>
    </span>
</th>
@if (in_array('email', $columns, true)) <td>{{ $person->email }}</td> @endif
@if (in_array('state', $columns, true)) <td class="whitespace-nowrap">{{ $attempt ? $stateOf($attempt) : __('No attempt') }}</td> @endif
@if (in_array('started', $columns, true)) <td>@if ($attempt)<x-datetime :value="$attempt->started_at" />@else – @endif</td> @endif
@if (in_array('completed', $columns, true)) <td>@if ($attempt?->submitted_at)<x-datetime :value="$attempt->submitted_at" />@else – @endif</td> @endif
@if (in_array('duration', $columns, true)) <td>{{ ($attempt ? \App\Quizzes\Taking\Progress::duration($attempt) : null) ?? '–' }}</td> @endif
@if (in_array('grade', $columns, true))
    @php $grade = $attempt ? $gradeOf($attempt) : null; @endphp
    <td class="font-semibold whitespace-nowrap">
        @if ($grade !== null)
            {{ number_format($grade, $quiz->decimals_grade) }}
        @elseif ($attempt?->status === \App\Enums\AttemptStatus::Submitted)
            <span class="font-normal">{{ __('Not yet graded') }}</span>
        @else
            –
        @endif
    </td>
@endif
