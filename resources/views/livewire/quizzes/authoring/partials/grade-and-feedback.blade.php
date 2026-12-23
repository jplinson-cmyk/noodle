{{-- What an answer is worth and what the student is told. path: such as form.answers.0 --}}
<div class="grid gap-3 sm:grid-cols-[10rem_1fr]">
    <flux:select wire:model="{{ $path }}.fraction" :label="__('Grade')">
        @foreach ($grades as $grade)
            <option value="{{ App\Quizzes\Authoring\QuestionFields::number($grade) }}">{{ $percent($grade) }}</option>
        @endforeach
    </flux:select>
    <flux:textarea wire:model="{{ $path }}.feedback" rows="1" :label="__('Feedback')" />
</div>
