<?php

namespace App\Livewire\Lesson;

use App\Lesson\Pages;
use App\Models\Activity;
use App\Models\LessonPage;
use Closure;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Adds a page to a lesson (after ?after=, or first) or edits one. */
class PageForm extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public string $type = 'content';

    #[Locked]
    public ?int $pageId = null;

    #[Locked]
    public ?int $afterId = null;

    public string $title = '';

    public ?string $body = '';

    public bool $in_menu = true;

    public bool $allows_several = false;

    /** @var list<array{id: string, text: string, match: string, feedback: string, points: string, jump: string}> */
    public array $answers = [];

    public function mount(Activity $activity, ?string $page = null): void
    {
        abort_unless($activity->type === 'lesson', 404);
        Gate::authorize('view', $activity);
        Gate::authorize('update', $activity);

        if ($page !== null) {
            $row = $activity->lesson->pages()->findOrFail((int) $page);
            $this->pageId = $row->id;
            $this->fill($row->only('type', 'title', 'body', 'in_menu', 'allows_several'));
            $this->answers = array_map(fn (array $answer) => array_map(strval(...), $answer + Pages::row()), $row->answers);

            return;
        }

        $type = request()->query('type', 'content');
        abort_unless(is_string($type) && isset(Pages::types()[$type]), 404);
        $after = request()->integer('after');
        $this->afterId = $after ? $activity->lesson->pages()->findOrFail($after)->id : null;
        $this->type = $type;
        $this->title = in_array($type, Pages::SIGNPOSTS, true) ? Pages::types()[$type] : '';
        $this->answers = Pages::blank($type, $type === 'end_of_branch' ? $this->branchAbove($after) : null);
    }

    public function hydrate(): void
    {
        Gate::authorize('update', $this->activity);
    }

    public function addRow(): void
    {
        [, $most] = Pages::ROWS[$this->type] ?? [0, 0];

        if (count($this->answers) < $most) {
            $this->answers[] = Pages::row($this->type === 'content' ? 'next' : 'this');
        }
    }

    public function removeRow(string $id): void
    {
        [$least] = Pages::ROWS[$this->type] ?? [PHP_INT_MAX];

        if (count($this->answers) > $least && ! in_array($id, ['right', 'wrong'], true)) {
            $this->answers = array_values(array_filter($this->answers, fn (array $row) => ($row['id'] ?? '') !== $id));
        }
    }

    public function save(): void
    {
        $before = $this->pageId ? $this->activity->lesson->pages()->findOrFail($this->pageId)->answers : [];
        [$least, $most] = Pages::ROWS[$this->type] ?? [1, 2];
        $hasPoints = in_array($this->type, Pages::QUESTIONS, true);
        $hasText = in_array($this->type, ['content', 'true_false', 'choice', 'short_answer', 'numeric'], true);
        $jumps = Rule::in(array_map(strval(...), array_keys(Pages::jumps($this->activity))));

        // Rows left empty are dropped, as long as enough others are filled in.
        $filled = array_values(array_filter($this->answers, fn ($row) => filled(data_get($row, 'text')) || filled(data_get($row, 'feedback'))));

        if ($hasText && isset(Pages::ROWS[$this->type]) && count($filled) >= $least) {
            $this->answers = $filled;
        }

        $valid = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'body' => ['nullable', Rule::requiredIf($hasPoints), 'string', 'max:200000'],
            'in_menu' => ['boolean'],
            'allows_several' => ['boolean'],
            'answers' => ['required', 'array', 'list', "min:{$least}", "max:{$most}", function (string $field, array $rows, Closure $fail) use ($hasPoints) {
                if ($hasPoints && $this->type !== 'essay' && collect($rows)->max(fn ($row) => (float) ($row['points'] ?? 0)) <= 0) {
                    $fail(__('Give at least one answer more than 0 points. That makes it the right one.'));
                }
            }],
            'answers.*' => ['array:id,text,match,feedback,points,jump'],
            'answers.*.id' => ['required', 'string', 'max:20', 'distinct', 'alpha_num:ascii'],
            'answers.*.text' => [$hasText ? 'required' : 'nullable', 'string', 'max:1000', ...$this->type === 'numeric' ? [$this->numberKey(...)] : []],
            'answers.*.match' => ['nullable', 'string', 'max:300'],
            'answers.*.feedback' => ['nullable', 'string', 'max:5000'],
            'answers.*.points' => $hasPoints ? ['required', 'numeric', 'decimal:0,2', 'between:0,1000'] : ['nullable'],
            'answers.*.jump' => ['required', 'string', $jumps],
        ], attributes: [
            'body' => __('question'), 'answers.*.text' => __('answer'), 'answers.*.points' => __('points'), 'answers.*.jump' => __('jump'),
        ]);

        if ($this->type === 'matching') {
            $pairs = array_filter($valid['answers'], fn (array $row, int $i) => $i > 1, ARRAY_FILTER_USE_BOTH);

            foreach ($pairs as $i => $pair) {
                $this->validate(["answers.{$i}.text" => ['required'], "answers.{$i}.match" => ['required']], attributes: ["answers.{$i}.text" => __('question'), "answers.{$i}.match" => __('Belongs to')]);
            }
        }

        $values = [
            'type' => $this->type,
            'title' => Str::squish($valid['title']),
            'body' => $valid['body'],
            'in_menu' => $valid['in_menu'],
            'allows_several' => $this->type === 'choice' && $valid['allows_several'],
            'answers' => array_map(fn (array $row) => [
                'id' => $row['id'],
                'text' => trim((string) $row['text']),
                'match' => trim((string) $row['match']),
                'feedback' => trim((string) $row['feedback']),
                'points' => $hasPoints ? (float) $row['points'] : 0,
                'jump' => $row['jump'],
            ], $valid['answers']),
        ];

        if ($this->pageId) {
            $this->activity->lesson->pages()->findOrFail($this->pageId)->update($values);
        } else {
            $page = Pages::add($this->activity->lesson, $this->afterId ? $this->activity->lesson->pages()->find($this->afterId) : null, $values);
            // Kept, so a second click changes this page instead of adding another.
            $this->pageId = $page->id;
        }

        session()->flash('status', $before ? __('Page saved.') : __('Page added.'));
        $this->redirect(route('lesson.pages', $this->activity).'#page-'.$this->pageId, navigate: true);
    }

    public function render(): View
    {
        return view('livewire.lesson.page-form', [
            'types' => Pages::types(),
            'jumps' => Pages::jumps($this->activity),
            'limits' => Pages::ROWS[$this->type] ?? null,
            'isQuestion' => in_array($this->type, Pages::QUESTIONS, true),
        ])->title($this->pageId ? __('Edit page') : __('Add page'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function numberKey(string $field, mixed $value, Closure $fail): void
    {
        $parts = explode(':', (string) $value);

        if (count($parts) > 2 || ! collect($parts)->every(fn (string $part) => is_numeric(trim($part))) || (count($parts) === 2 && (float) $parts[0] > (float) $parts[1])) {
            $fail(__('Type a number, or the lowest and the highest with a colon between, like 4.5:5.5.'));
        }
    }

    /** The content page an "End of branch" goes back to. */
    private function branchAbove(int $after): ?LessonPage
    {
        $pages = $this->activity->lesson->pages;
        $at = $pages->search(fn (LessonPage $page) => $page->id === $after);

        return $at === false ? null : $pages->take($at + 1)->where('type', 'content')->last();
    }
}
