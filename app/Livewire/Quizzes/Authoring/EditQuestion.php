<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\QuestionType;
use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\Formula;
use App\Quizzes\Authoring\QuestionFields;
use App\Quizzes\Authoring\QuizContents;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Writes a new question or a new version of one. */
class EditQuestion extends Component
{
    use WorksInBank;

    /** Null = a new question. */
    #[Locked]
    public ?int $questionId = null;

    #[Locked]
    public QuestionType $type;

    /** The quiz to go back to, and to put a new question in. */
    #[Locked]
    public ?int $quizId = null;

    #[Locked]
    public ?int $page = null;

    #[Locked]
    public string $status = '';

    public string|int $category_id = '';

    public string $id_number = '';

    /** Separated by commas. */
    public string $tags = '';

    public string $state = 'ready';

    /** @var array<string, mixed> see App\Quizzes\Authoring\QuestionFields */
    public array $form = [];

    public function mount(Course $course, ?int $question = null): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);

        $this->quizId = $this->quiz(request()->integer('quiz') ?: null)?->id;

        if ($question === null) {
            $type = request()->query('type');
            $this->type = QuestionType::tryFrom(is_string($type) ? $type : '') ?? abort(404);
            $this->page = request()->integer('page') ?: null;
            $this->category_id = (request()->integer('category') ? $this->category(request()->integer('category')) : QuestionCategory::defaultFor($course))->id;
            $this->form = QuestionFields::blank($this->type);

            return;
        }

        $record = $this->question($question);
        $this->questionId = $record->id;
        $this->type = $record->type;
        $this->category_id = $record->category_id;
        $this->id_number = $record->id_number ?? '';
        $this->state = $record->status;
        $this->tags = $record->tags->pluck('tag')->implode(', ');
        $this->form = QuestionFields::load($record->latestVersion);
    }

    /** "Blanks for 3 more choices" and its relatives. */
    public function addRows(string $list, int $count = 3): void
    {
        abort_unless(isset(QuestionFields::ROWS[$list]) && $count >= 1 && $count <= 5, 404);

        $rows = array_values($this->form[$list] ?? []);
        $this->form[$list] = [...$rows, ...QuestionFields::rows($list, min($count, max(0, QuestionFields::MOST_ROWS - count($rows))))];
        $this->js("document.getElementById('{$list}-".count($rows)."')?.focus()");
    }

    /** Gives every {name} in the text and the formulas a row for its numbers. */
    public function findWildcards(): void
    {
        abort_unless($this->type === QuestionType::Calculated, 404);

        $known = array_column($this->form['wildcards'] ?? [], null, 'name');
        $names = Formula::wildcards((string) $this->form['text'], ...array_map(strval(...), array_column($this->form['answers'], 'text')));

        $this->form['wildcards'] = array_map(fn (string $name) => $known[$name] ?? ['name' => $name, 'min' => '1', 'max' => '10', 'decimals' => '0'], array_slice($names, 0, QuestionFields::MOST_ROWS));
        $this->resetValidation('form.wildcards');
    }

    /** $stay keeps the form open: "Save changes and continue editing". */
    public function save(bool $stay = false): void
    {
        $this->status = '';

        $valid = $this->validate([
            'category_id' => ['required', 'integer'],
            'id_number' => ['nullable', 'string', 'max:100'],
            'tags' => ['nullable', 'string', 'max:1000'],
            'state' => ['required', Rule::in(Question::STATUSES)],
            'form' => ['required', 'array:'.implode(',', array_keys(QuestionFields::blank($this->type)))],
            ...Arr::prependKeysWith(QuestionFields::rules($this->type), 'form.'),
        ], QuestionFields::messages(), $this->names());

        $category = $this->category($valid['category_id']);
        $version = QuestionFields::toVersion($this->type, $valid['form'] + QuestionFields::blank($this->type));
        $quiz = $this->quiz($this->quizId);

        $question = DB::transaction(function () use ($valid, $category, $version, $quiz) {
            $question = Bank::save($this->questionId ? $this->question($this->questionId) : null, $category, auth()->user(), $version, [
                'id_number' => trim((string) $valid['id_number']) ?: null,
                'status' => $valid['state'],
            ]);
            Bank::tag($question, explode(',', (string) $valid['tags']));

            if ($quiz !== null && $this->questionId === null && $question->status === 'ready') {
                QuizContents::add($quiz, [$question], $this->page);
            }

            return $question;
        });

        $message = match (true) {
            $this->questionId === null && $quiz !== null && $question->status === 'draft' => __('Question saved as a draft. Set it to Ready and add it from the question bank to use it in this quiz.'),
            $question->answers()->exists() => __('Question saved. Attempts already started keep the old version.'),
            default => __('Question saved.'),
        };

        if ($stay && $this->questionId !== null) {
            $this->type = $question->type;
            $this->form = QuestionFields::load($question->latestVersion);
            $this->status = $message;

            return;
        }

        session()->flash('status', $message);
        $this->redirect($stay
            ? route('courses.questions.edit', array_filter(['course' => $this->course, 'question' => $question->id, 'quiz' => $this->quizId]))
            : $this->backUrl(), navigate: true);
    }

    public function render(): View
    {
        $title = $this->questionId ? __('Edit question') : __('New question');

        return view('livewire.quizzes.authoring.edit-question', [
            'title' => $title,
            'back' => $this->backUrl(),
            'quiz' => $this->quiz($this->quizId),
            'categories' => Bank::tree($this->course),
            'grades' => QuestionFields::GRADES,
            'allTags' => Bank::tags($this->course),
            'version' => $this->questionId ? $this->question($this->questionId)->versions()->max('number') : null,
        ])->title($title)->layoutData(['course' => $this->course]);
    }

    private function quiz(?int $id): ?Activity
    {
        return $id === null ? null : $this->course->activities()->where('type', 'quiz')->findOrFail($id);
    }

    private function backUrl(): string
    {
        return $this->quizId
            ? route('quizzes.questions', $this->quizId)
            : route('courses.questions', ['course' => $this->course, 'category' => $this->category_id]);
    }

    /** @return array<string, string> readable names for the messages of Laravel */
    private function names(): array
    {
        return [
            'category_id' => __('category'),
            'id_number' => __('ID number'),
            'state' => __('status'),
            'form.name' => __('question name'),
            'form.text' => __('question text'),
            'form.default_mark' => __('default mark'),
            'form.penalty' => __('penalty'),
            'form.*.*.fraction' => __('grade'),
            'form.answers.*.tolerance' => __('accepted error'),
            'form.choices.*.text' => __('choice'),
            'form.units.*.name' => __('unit'),
            'form.units.*.multiplier' => __('multiplier'),
            'form.wildcards.*.min' => __('lowest value'),
            'form.wildcards.*.max' => __('highest value'),
            'form.wildcards.*.decimals' => __('decimal places'),
            'form.decimals' => __('decimal places'),
            'form.items.*.text' => __('item'),
            'form.pairs.*.answer' => __('answer'),
            'form.words.*.group' => __('group'),
            'form.file_types' => __('accepted file types'),
            'form.max_file_mb' => __('maximum file size'),
        ];
    }
}
