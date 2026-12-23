<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\QuestionType;
use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Models\QuestionVersion;
use App\Models\User;
use App\Quizzes\Authoring\Bank;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** The questions of a course, whichever quiz uses them. */
class QuestionBank extends Component
{
    use WithPagination, WorksInBank;

    private const PER_PAGE = 25;

    /** The properties that filter the list, in the order of the menu. */
    private const FILTERS = ['search', 'type', 'tag', 'state', 'creator'];

    private const SORTS = ['name', 'type', 'status', 'created_at', 'updated_at'];

    #[Url(as: 'category')]
    public string|int $category_id = '';

    #[Url(as: 'sub')]
    public bool $subcategories = true;

    #[Url(except: '')]
    public string $search = '';

    #[Url(except: '')]
    public string $type = '';

    #[Url(except: '')]
    public string $tag = '';

    #[Url(except: '')]
    public string $state = '';

    #[Url(except: '')]
    public string $creator = '';

    /** @var list<string> the filters open in the form */
    #[Locked]
    public array $conditions = ['search'];

    /** @var array<string, mixed> what is filled in there, by filter; it counts after "Apply filters" */
    public array $draft = [];

    #[Url(except: 'created_at')]
    public string $sort = 'created_at';

    #[Url(except: true)]
    public bool $descending = true;

    /** @var array<int, string> */
    public array $selected = [];

    /** Where "Move to" puts the selected questions. */
    public string|int $target = '';

    /** The question whose tags or history is open. */
    #[Locked]
    public ?int $openId = null;

    /** Separated by commas. */
    public string $tags = '';

    #[Locked]
    public string $status = '';

    public function mount(Course $course): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);

        $this->category_id = QuestionCategory::where('course_id', $course->id)->find((int) $this->category_id)->id ?? QuestionCategory::defaultFor($course)->id;
        $this->draft = $this->only(self::FILTERS);
        $this->conditions = array_values(array_filter(self::FILTERS, fn (string $filter) => $filter === 'search' || $this->{$filter} !== ''));
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['category_id', 'subcategories', 'search', 'type', 'tag', 'state', 'creator'], true)) {
            $this->resetPage();
            $this->reset('selected');
        }
    }

    public function addCondition(string $filter): void
    {
        abort_unless(in_array($filter, self::FILTERS, true), 404);

        $this->conditions = array_values(array_unique([...$this->conditions, $filter]));
        $this->js("document.getElementById('filter-{$filter}')?.focus()");
    }

    /** Takes a condition out of the form, and its filter off the list. */
    public function dropCondition(string $filter): void
    {
        abort_unless(in_array($filter, self::FILTERS, true), 404);

        $this->conditions = array_values(array_diff($this->conditions, [$filter]));
        $this->draft[$filter] = '';
        $this->reset($filter, 'selected');
        $this->resetPage();
        $this->js("document.getElementById('add-condition')?.focus()");
    }

    public function applyFilters(): void
    {
        $this->validate(['draft' => ['array:'.implode(',', self::FILTERS)], 'draft.*' => ['nullable', 'string', 'max:100']]);

        foreach (self::FILTERS as $filter) {
            $this->{$filter} = in_array($filter, $this->conditions, true) ? trim((string) ($this->draft[$filter] ?? '')) : '';
        }

        $this->reset('selected');
        $this->resetPage();
    }

    public function clearFilters(): void
    {
        $this->reset([...self::FILTERS, 'conditions', 'draft', 'selected']);
        $this->resetPage();
    }

    public function sortBy(string $column): void
    {
        abort_unless(in_array($column, self::SORTS, true), 404);

        $this->descending = $this->sort === $column ? ! $this->descending : false;
        $this->sort = $column;
        $this->resetPage();
    }

    public function changeStatus(int $id, string $state): void
    {
        abort_unless(in_array($state, Question::STATUSES, true), 404);

        $this->question($id)->update(['status' => $state]);
        $this->status = $state === 'draft' ? __('Question is a draft. Quizzes that have it keep it.') : __('Question is ready.');
    }

    public function duplicate(int $id): void
    {
        Bank::duplicate($this->question($id), auth()->user());
        $this->status = __('Question duplicated.');
    }

    public function delete(int $id): void
    {
        $this->question($id)->delete();
        $this->reset('selected');
        $this->status = __('Question deleted. Quizzes that use it keep it.');
        $this->js("document.getElementById('bank-table')?.focus()");
    }

    public function deleteSelected(): void
    {
        $count = $this->chosen()->get()->each->delete()->count();
        $this->reset('selected');
        $this->status = trans_choice(':count question deleted. Quizzes that use it keep it.|:count questions deleted. Quizzes that use them keep them.', $count);
    }

    public function moveSelected(): void
    {
        $this->validate(['target' => ['required', 'integer']], ['target.required' => __('Choose a category.')]);

        $category = $this->category($this->target);
        $count = $this->chosen()->update(['category_id' => $category->id]);
        $this->reset('selected', 'target');
        $this->status = trans_choice(':count question moved to :category.|:count questions moved to :category.', $count, ['category' => $category->name]);
    }

    public function editTags(int $id): void
    {
        $this->tags = $this->question($id)->tags()->pluck('tag')->implode(', ');
        $this->openId = $id;
        $this->resetValidation();
        Flux::modal('tags')->show();
    }

    public function saveTags(): void
    {
        $valid = $this->validate(['tags' => ['nullable', 'string', 'max:1000']]);

        Bank::tag($this->question((int) $this->openId), explode(',', (string) $valid['tags']));
        Flux::modal('tags')->close();
        $this->reset('openId', 'tags');
        $this->status = __('Tags saved.');
    }

    public function showHistory(int $id): void
    {
        $this->openId = $this->question($id)->id;
        Flux::modal('history')->show();
    }

    public function render(): View
    {
        $all = Bank::questions($this->course);

        return view('livewire.quizzes.authoring.question-bank', [
            'tabs' => $this->bankTabs(),
            'categories' => Bank::tree($this->course),
            'category' => $this->category($this->category_id),
            'questions' => $this->query()->paginate(self::PER_PAGE),
            'types' => QuestionType::choosable(),
            'allTags' => Bank::tags($this->course),
            'creators' => User::whereIn('id', (clone $all)->whereNotNull('created_by')->select('created_by'))->orderBy('name')->pluck('name', 'id'),
            'filterNames' => ['search' => __('Search'), 'type' => __('Type'), 'tag' => __('Tag'), 'state' => __('Status'), 'creator' => __('Created by')],
            'filtered' => implode('', $this->only(self::FILTERS)) !== '',
            'open' => $this->openId ? $this->question($this->openId)->load('latestVersion', 'versions.creator') : null,
        ])->title(__('Question bank'))->layoutData(['course' => $this->course, 'wide' => true]);
    }

    /** @return Builder<Question> */
    private function query(): Builder
    {
        $category = $this->category($this->category_id)->id;
        $sort = in_array($this->sort, self::SORTS, true) ? $this->sort : 'created_at';
        $name = QuestionVersion::select('name')->whereColumn('question_id', 'questions.id')->orderByDesc('number')->limit(1);

        return Bank::questions($this->course)
            ->whereIn('category_id', $this->subcategories ? Bank::withChildren($this->course->id, $category) : [$category])
            ->tap(fn (Builder $query) => Bank::search($query, $this->search))
            // One entry in the menu stands for both kinds of multiple choice.
            ->when($this->type !== '', fn ($query) => $query->whereIn('type', $this->type === 'single_choice' ? ['single_choice', 'multiple_choice'] : [$this->type]))
            ->when($this->tag !== '', fn ($query) => $query->whereHas('tags', fn ($tags) => $tags->where('tag', $this->tag)))
            ->when($this->state !== '', fn ($query) => $query->where('status', $this->state))
            ->when((int) $this->creator > 0, fn ($query) => $query->where('created_by', (int) $this->creator))
            ->with(['latestVersion:question_versions.id,question_versions.question_id,question_versions.number,question_versions.name,question_versions.text,question_versions.created_by',
                'latestVersion.creator:id,name', 'creator:id,name', 'tags', 'category:id,name'])
            ->withCount(['slots as quizzes_count' => fn ($slots) => $slots->select(DB::raw('count(distinct activity_id)'))])
            ->withMax('answers as last_used_at', 'created_at')
            ->orderBy($sort === 'name' ? $name : $sort, $this->descending ? 'desc' : 'asc')
            ->orderBy('id', $this->descending ? 'desc' : 'asc');
    }

    /** @return Builder<Question> the ticked questions, of this course only */
    private function chosen(): Builder
    {
        return Bank::questions($this->course)->whereIn('id', array_map(intval(...), array_filter($this->selected, is_scalar(...))));
    }
}
