<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Audit\Audit;
use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\Course;
use App\Models\QuestionCategory;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\Transfer;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Writes a category of the bank to a file. */
class ExportQuestions extends Component
{
    use WorksInBank;

    public string $format = 'xml';

    public string|int $category_id = '';

    public bool $subcategories = true;

    public bool $write_categories = true;

    #[Locked]
    public string $status = '';

    public function mount(Course $course): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);
        $this->category_id = QuestionCategory::defaultFor($course)->id;
    }

    public function export(): ?StreamedResponse
    {
        $valid = $this->validate([
            'format' => ['required', Rule::in(array_keys(Transfer::FORMATS))],
            'category_id' => ['required', 'integer'],
            'subcategories' => ['boolean'],
            'write_categories' => ['boolean'],
        ], attributes: ['category_id' => __('category')]);

        $category = $this->category($valid['category_id']);
        $file = Transfer::export($valid['format'], $this->course, $category, $valid['subcategories'], $valid['write_categories']);

        $this->status = implode(' ', array_filter([
            trans_choice('{0}No questions to export here.|{1}:count question exported.|[2,*]:count questions exported.', $file['count']),
            $file['left_out'] ? trans_choice(':count question was left out, because this format has no such type.|:count questions were left out, because this format has no such type.', $file['left_out']) : null,
        ]));

        if ($file['count'] === 0) {
            return null;
        }

        Audit::log('questions.exported', $this->course, $this->course, ['count' => $file['count']]);

        return response()->streamDownload(
            fn () => print ($file['text']),
            'questions-'.(Str::slug($category->name) ?: 'category').'-'.now()->format('Ymd-Hi').($valid['format'] === 'xml' ? '.xml' : '.txt'),
            ['Content-Type' => $valid['format'] === 'xml' ? 'application/xml' : 'text/plain; charset=UTF-8'],
        );
    }

    public function render(): View
    {
        return view('livewire.quizzes.authoring.export-questions', [
            'tabs' => $this->bankTabs(),
            'categories' => Bank::tree($this->course),
        ])->title(__('Export questions'))->layoutData(['course' => $this->course]);
    }
}
