<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\Course;
use App\Models\QuestionCategory;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\Transfer;
use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Reads questions from a file into the bank. */
class ImportQuestions extends Component
{
    use WithFileUploads, WorksInBank;

    public string $format = 'gift';

    public string|int $category_id = '';

    public bool $file_categories = false;

    /** What to do with a grade that is not in the list: error or nearest. */
    public string $match_grades = 'error';

    public bool $stop_on_error = true;

    public $file = null;

    /** @var array{names: list<string>, problems: list<string>}|null */
    #[Locked]
    public ?array $result = null;

    public function mount(Course $course): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);
        $this->category_id = QuestionCategory::defaultFor($course)->id;
    }

    public function import(): void
    {
        $valid = $this->validate([
            'format' => ['required', Rule::in(array_keys(Transfer::FORMATS))],
            'category_id' => ['required', 'integer'],
            'file_categories' => ['boolean'],
            'match_grades' => ['required', Rule::in(['error', 'nearest'])],
            'stop_on_error' => ['boolean'],
            'file' => ['required', 'file', 'extensions:txt,gift,xml', 'max:'.(1024 * (int) Settings::get('max_upload_mb'))],
        ], attributes: ['category_id' => __('category')]);

        $this->result = Transfer::import($valid['format'], (string) $this->file->get(), $this->category($valid['category_id']), auth()->user(),
            $valid['file_categories'], $valid['match_grades'] === 'nearest', $valid['stop_on_error']);

        $this->file->delete();
        $this->reset('file');
        $this->js("document.getElementById('import-result')?.focus()");
    }

    public function again(): void
    {
        $this->reset('result');
    }

    public function render(): View
    {
        return view('livewire.quizzes.authoring.import-questions', [
            'tabs' => $this->bankTabs(),
            'categories' => Bank::tree($this->course),
        ])->title(__('Import questions'))->layoutData(['course' => $this->course]);
    }
}
