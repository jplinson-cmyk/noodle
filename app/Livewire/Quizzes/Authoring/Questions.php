<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\QuestionType;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuizAnswer;
use App\Models\QuizSection;
use App\Models\QuizSlot;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Authoring\Bank;
use App\Quizzes\Authoring\QuizContents;
use App\Quizzes\Authoring\RemarkQuestion;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** "Edit questions": what a quiz contains, in which order and on which page. */
class Questions extends Component
{
    /** Bank questions shown at once in the dialog. Search finds the rest. */
    private const BANK_ROWS = 100;

    #[Locked]
    public Activity $activity;

    /** The result of the last action, read out by screen readers. */
    #[Locked]
    public string $status = '';

    public string $max_points = '';

    public string|int $per_page = 1;

    public bool $selecting = false;

    /** @var array<int, string> slot ids */
    public array $selected = [];

    /** bank or random: the dialog whose lists are loaded. */
    #[Locked]
    public string $dialog = '';

    /** Where the dialog adds questions. Null = at the end. */
    #[Locked]
    public ?int $page = null;

    /** The random slot the dialog changes. Null = it adds new ones. */
    #[Locked]
    public ?int $editingId = null;

    public string|int $category_id = '';

    public bool $subcategories = true;

    public string $search = '';

    /** @var array<int, string> question ids */
    public array $picked = [];

    /** @var array<int, string> */
    public array $tags = [];

    public string|int $count = 1;

    /** Before every action. */
    public function hydrate(): void
    {
        $this->authorizeEdit();
    }

    public function mount(): void
    {
        $this->authorizeEdit();

        $this->max_points = (string) (float) GradeBook::itemFor($this->activity)->max_points;
        $this->per_page = $this->activity->quiz->questions_per_page;
    }

    public function saveMaxPoints(): void
    {
        $valid = $this->validate(['max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999']], attributes: ['max_points' => __('maximum grade')]);

        GradeBook::updateItem(GradeBook::itemFor($this->activity), $valid);
        $this->status = __('Maximum grade saved.');
    }

    public function repaginate(): void
    {
        $valid = $this->validate(['per_page' => ['required', 'integer', 'between:0,50']], attributes: ['per_page' => __('questions per page')]);

        QuizContents::repaginate($this->activity, (int) $valid['per_page']);
        Flux::modal('repaginate')->close();
        $this->status = __('The questions are on new pages.');
    }

    public function saveMark(int $id, string $mark): void
    {
        $slot = $this->slot($id);
        $valid = $this->check("mark.{$id}", $mark, ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:999999.99'], __('mark'));

        $slot->update(['mark' => $valid]);
        $this->status = __('Mark saved. It counts for new attempts.');
    }

    /** '' = always the latest version. */
    public function useVersion(int $id, string $number): void
    {
        $slot = $this->slot($id);
        abort_if($slot->isRandom(), 404);

        if ($number !== '') {
            // Written into the query, because PostgreSQL stops with an error at a value too big for the column.
            $slot->question->versions()->whereIntegerInRaw('number', [(int) $number])->firstOrFail();
        }

        $slot->update(['version' => $number === '' ? null : (int) $number]);
        $this->status = $number === '' ? __('This quiz now uses the latest version.') : __('This quiz now uses version :number.', ['number' => $number]);
    }

    /** One step up or down, for the arrow buttons. */
    public function move(int $id, int $by): void
    {
        $slots = $this->activity->slots()->get();
        $from = $slots->search(fn (QuizSlot $slot) => $slot->id === $id);
        abort_if($from === false, 404);

        $slot = $slots[$from];

        if ($beside = $slots[$from + ($by <=> 0)] ?? null) {
            // Onto the page of its neighbour first, past the neighbour with the next press.
            QuizContents::place($this->activity, $slot, $beside, before: ($by < 0) === ($beside->page === $slot->page));
        }

        $slot->refresh();
        $this->status = __('Question is now number :to of :all, on page :page.', ['to' => $slot->position, 'all' => $slots->count(), 'page' => $slot->page]);
        $this->focus($by < 0 ? "up-{$id}" : "down-{$id}");
    }

    /** After a drag. $position counts from 0 on that page. */
    public function sortSlot(int $id, int $position, int $page): void
    {
        $slot = $this->slot($id);
        $others = $this->activity->slots()->whereIntegerInRaw('page', [$page])->whereKeyNot($id)->get();

        if ($others->isNotEmpty()) {
            $before = $others->get($position);
            QuizContents::place($this->activity, $slot, $before ?? $others->last(), before: $before !== null);
        }
    }

    public function changeBreak(int $id): void
    {
        $slot = $this->slot($id);
        QuizContents::toggleBreak($this->activity, $slot);

        $this->status = $slot->refresh()->page > 1 ? __('Pages changed. Question :number is on page :page.', ['number' => $slot->position, 'page' => $slot->page]) : '';
        $this->focus("break-{$id}");
    }

    public function delete(int $id): void
    {
        $this->remove([$this->slot($id)->id]);
    }

    public function deleteSelected(): void
    {
        if ($this->selected !== []) {
            $this->remove(array_map(intval(...), $this->selected));
        }
    }

    public function addHeading(int $page): void
    {
        $first = $this->activity->slots()->whereIntegerInRaw('page', [$page])->firstOrFail();

        try {
            QuizContents::addSection($this->activity, $first, __('New section'));
        } catch (ValidationException $e) {
            $this->status = $e->getMessage();

            return;
        }

        $this->status = __('Section added. Give it a name.');
        $this->focus('section-'.$first->refresh()->section_id);
    }

    public function renameSection(int $id, string $heading): void
    {
        $section = $this->section($id);
        $heading = $this->check("heading.{$id}", trim($heading), ['nullable', 'string', 'max:200'], __('section heading'));

        $section->update(['heading' => $heading ?: null]);
        $this->status = __('Section heading saved.');
    }

    public function shuffleSection(int $id, bool $shuffle): void
    {
        $this->section($id)->update(['shuffle' => $shuffle]);
        $this->status = $shuffle ? __('The questions of this section are mixed in each attempt.') : __('The questions of this section keep their order.');
    }

    public function removeSection(int $id): void
    {
        QuizContents::removeSection($this->activity, $this->section($id));
        $this->status = __('Section heading deleted. Its questions stay.');
        $this->focus('questions-title');
    }

    /** Opens "from question bank" or "a random question". */
    public function openDialog(string $dialog, ?int $page = null): void
    {
        abort_unless(in_array($dialog, ['bank', 'random'], true), 404);

        $this->reset('subcategories', 'search', 'picked', 'tags', 'count', 'editingId');
        $this->resetValidation();
        $this->dialog = $dialog;
        $this->page = $page;
        $this->category_id = $this->category_id ?: QuestionCategory::defaultFor($this->activity->course)->id;

        Flux::modal($dialog)->show();
    }

    public function editRandom(int $id): void
    {
        $slot = $this->slot($id);
        abort_unless($slot->isRandom(), 404);

        $this->openDialog('random');
        $this->editingId = $slot->id;
        $this->category_id = $slot->random_category_id;
        $this->subcategories = $slot->random_subcategories;
        $this->tags = $slot->random_tags ?? [];
    }

    public function addPicked(): void
    {
        $this->validate(['picked' => ['required', 'array', 'max:'.self::BANK_ROWS], 'picked.*' => ['integer']], ['picked.required' => __('Tick at least one question.')]);

        $questions = Bank::questions($this->activity->course)->where('status', 'ready')->whereNotIn('id', $this->activity->slots()->whereNotNull('question_id')->select('question_id'))
            ->with('latestVersion')->findMany($this->picked)->sortBy(fn (Question $question) => array_search((string) $question->id, $this->picked));

        QuizContents::add($this->activity, $questions, $this->page);
        $this->added($questions->count());
    }

    public function addRandom(): void
    {
        $valid = $this->validate([
            'category_id' => ['required', 'integer'],
            'subcategories' => ['boolean'],
            'tags' => ['array', 'max:20'],
            'tags.*' => ['string', 'max:60'],
            'count' => ['required', 'integer', 'between:1,'.QuizContents::MOST_RANDOM],
        ], attributes: ['count' => __('number of random questions')]);

        if ($this->editingId !== null) {
            $slot = $this->slot($this->editingId);
            abort_unless($slot->isRandom(), 404);

            $slot->update(['random_category_id' => $this->category()->id, 'random_subcategories' => $valid['subcategories'], 'random_tags' => array_values($valid['tags']) ?: null]);
            $this->reset('dialog', 'editingId');
            Flux::modal('random')->close();
            $this->status = __('Random question changed. It counts for new attempts.');

            return;
        }

        if ($valid['count'] > $left = $this->left()) {
            throw ValidationException::withMessages(['count' => trans_choice('{0}No ready question is left to draw here.|{1}Only 1 ready question is left to draw here.|[2,*]Only :count ready questions are left to draw here.', $left)]);
        }

        QuizContents::addRandom($this->activity, $this->category(), $valid['subcategories'], $valid['tags'], (int) $valid['count'], $this->page);
        $this->added((int) $valid['count']);
    }

    /** Marks earlier attempts again with the answer key of the version this quiz uses. */
    public function remark(int $id, RemarkQuestion $remark): void
    {
        $slot = $this->slot($id);
        $question = $slot->question;

        abort_if($question === null || in_array($question->type, [QuestionType::Essay, QuestionType::Description], true), 404);

        $result = $remark($question, $this->activity, $slot->currentVersion());

        $this->status = implode(' ', array_filter([
            trans_choice('Updated the right answer in :count attempt.|Updated the right answer in :count attempts.', $result['updated']),
            $result['by_hand'] ? __('Skipped :n marked by a person.', ['n' => $result['by_hand']]) : null,
            $result['changed'] ? __('Skipped :n that showed other choices.', ['n' => $result['changed']]) : null,
        ]));
    }

    public function render(): View
    {
        $slots = $this->slots();

        return view('livewire.quizzes.authoring.questions', [
            'allSlots' => $slots, // Livewire keeps $slots for itself
            'sections' => $this->activity->quiz->sections()->get(),
            'total' => (float) $slots->whereNotNull('number')->sum('mark'),
            'problem' => $slots->isNotEmpty() ? AttemptQuestions::problem($this->activity) : null,
            'categories' => $this->dialog ? Bank::tree($this->activity->course) : collect(),
            'bank' => $this->dialog === 'bank' ? $this->bank() : collect(),
            'random' => $this->dialog === 'random' ? [
                'tags' => Bank::tags($this->activity->course),
                'available' => $this->left(),
            ] : null,
        ])
            ->title(__('Questions: :quiz', ['quiz' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Collection<int, QuizSlot> each with number (null for a description) and used */
    private function slots(): Collection
    {
        $slots = $this->activity->slots()->with([
            // Without answer_key: this page never needs it.
            'question.versions' => fn ($versions) => $versions->select('id', 'question_id', 'number', 'type', 'name', 'text', 'content'),
            'randomCategory',
        ])->get();
        $used = QuizAnswer::whereIn('question_id', $slots->pluck('question_id')->filter())
            ->whereHas('attempt', fn ($attempt) => $attempt->where('activity_id', $this->activity->id))->distinct()->pluck('question_id')->all();
        $number = 0;

        return $slots->each(function (QuizSlot $slot) use ($used, &$number) {
            $slot->question?->setRelation('latestVersion', $slot->question->versions->first());
            $isText = $slot->question?->type === QuestionType::Description;
            $slot->setAttribute('number', $isText ? null : ++$number);
            $slot->setAttribute('used', ! $isText && $slot->question?->type !== QuestionType::Essay && in_array($slot->question_id, $used, true));
        });
    }

    /**
     * How many questions a random question of the chosen kind can still draw: a quiz never asks the same one twice.
     * shortcut: random questions from an overlapping category are not counted, AttemptQuestions::problem() warns about those.
     */
    private function left(): int
    {
        $tags = array_values(array_filter($this->tags, is_string(...)));
        $others = $this->activity->slots()->whereKeyNot($this->editingId)->get();
        $ready = Bank::drawable($this->activity->course_id, $this->category()->id, $this->subcategories, $tags)
            ->whereNotIn('id', $others->pluck('question_id')->filter())->count();

        return max(0, $ready - $others->where('random_category_id', $this->category()->id)
            ->where('random_subcategories', $this->subcategories)->filter(fn (QuizSlot $slot) => ($slot->random_tags ?? []) === $tags)->count());
    }

    /** @return Collection<int, Question> ready questions of the chosen category, with latestVersion and in_quiz */
    private function bank(): Collection
    {
        $category = $this->category()->id;
        $inQuiz = $this->activity->slots()->whereNotNull('question_id')->pluck('question_id')->all();

        return Bank::questions($this->activity->course)
            ->where('status', 'ready')
            ->whereIn('category_id', $this->subcategories ? Bank::withChildren($this->activity->course_id, $category) : [$category])
            ->tap(fn ($query) => Bank::search($query, $this->search))
            ->with('latestVersion:question_versions.id,question_versions.question_id,question_versions.number,question_versions.name,question_versions.text')
            ->latest('id')->limit(self::BANK_ROWS)->get()
            ->each(fn (Question $question) => $question->setAttribute('in_quiz', in_array($question->id, $inQuiz, true)));
    }

    private function added(int $count): void
    {
        $dialog = $this->dialog;
        $this->reset('dialog', 'page');
        Flux::modal($dialog)->close();
        $this->status = trans_choice(':count question added.|:count questions added.', $count);
    }

    /** @param  array<int, int>  $ids */
    private function remove(array $ids): void
    {
        QuizContents::remove($this->activity, $ids);
        $this->reset('selected');
        $this->status = trans_choice('Question removed from the quiz. It is still in the question bank.|:count questions removed from the quiz. They are still in the question bank.', count($ids));
        $this->focus('questions-title');
    }

    /**
     * Validates one value that is not a property, and shows its error under $field.
     *
     * @param  list<mixed>  $rules
     */
    private function check(string $field, string $value, array $rules, string $name): mixed
    {
        $this->resetValidation($field);
        $validator = Validator::make(['value' => $value], ['value' => $rules], attributes: ['value' => $name]);

        if ($validator->fails()) {
            throw ValidationException::withMessages([$field => $validator->errors()->first()]);
        }

        return $value;
    }

    private function authorizeEdit(): void
    {
        // Livewire reloads a deleted record as if it were still there.
        abort_if($this->activity->trashed() || $this->activity->type !== 'quiz', 404);

        Gate::authorize('update', $this->activity);
    }

    /** The pressed button moves or goes away, so keyboard users would lose their place. */
    private function focus(string $elementId): void
    {
        $this->js("document.getElementById('{$elementId}')?.focus()");
    }

    private function slot(int $id): QuizSlot
    {
        return $this->activity->slots()->findOrFail($id);
    }

    private function section(int $id): QuizSection
    {
        return $this->activity->quiz->sections()->findOrFail($id);
    }

    private function category(): QuestionCategory
    {
        return QuestionCategory::where('course_id', $this->activity->course_id)->findOrFail((int) $this->category_id);
    }
}
