<?php

namespace App\Livewire\Quizzes\Question;

use App\Models\QuizAnswer;
use App\Quizzes\EssayFiles;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/** The files of one essay answer while the attempt is open. Every change is saved at once, like the text beside it. */
class AnswerFiles extends Component
{
    use WithFileUploads;

    #[Locked]
    public int $answerId;

    /** The id of the text box that links to files go into. Null = the text takes no files. */
    #[Locked]
    public ?string $textBox = null;

    /** @var array<TemporaryUploadedFile> */
    public array $uploads = [];

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        Gate::authorize('view', $this->answer()->attempt);
    }

    public function updatedUploads(): void
    {
        $uploads = $this->uploads;
        $this->reset('uploads');

        EssayFiles::add($this->openAnswer(), $uploads, auth()->user());
        $this->refreshPage();
    }

    public function removeFile(int $id): void
    {
        EssayFiles::remove($this->openAnswer(), $id);
        $this->refreshPage();
    }

    public function render(): View
    {
        $answer = $this->answer();

        return view('livewire.quizzes.question.answer-files', [
            'question' => $answer->question,
            'files' => $answer->response['files'] ?? [],
        ]);
    }

    private function answer(): QuizAnswer
    {
        return QuizAnswer::with('attempt')->findOrFail($this->answerId, ['id', 'quiz_attempt_id', 'question', 'response']);
    }

    private function openAnswer(): QuizAnswer
    {
        $this->resetValidation();
        $answer = $this->answer();

        if (Gate::denies('update', $answer->attempt)) {
            throw ValidationException::withMessages(['uploads' => __('This attempt has ended. Nothing more can be saved.')]);
        }

        return $answer;
    }

    /** The page around this shows whether the question is answered. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
    }
}
