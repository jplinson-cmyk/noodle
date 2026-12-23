<?php

namespace App\Livewire\Admin;

use App\Audit\Audit;
use App\Courses\Categories;
use App\Courses\Enrolments;
use App\Models\Category;
use App\Models\Course;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Manage courses and categories: the tree, the courses of one category, and the details of one course. */
#[Title('Manage courses and categories')]
class CategoryManager extends Component
{
    use WithPagination;

    private const array SORTS = ['title' => 'title', 'code' => 'code', 'newest' => 'created_at'];

    /** both, categories or courses */
    #[Url(as: 'view', except: 'both')]
    public string $parts = 'both';

    /** Everything from the address is only used to look something up. */
    #[Url(as: 'category')]
    public string $chosen = '';

    #[Url(as: 'course', except: '')]
    public string $details = '';

    #[Url(except: '')]
    public string $search = '';

    #[Url(except: '')]
    public string $status = '';

    #[Url(except: 'title')]
    public string $sort = 'title';

    /** @var list<string> */
    public array $picked = [];

    public string $moveTo = '';

    #[Locked]
    public ?int $deleting = null;

    public string $deleteInto = '';

    public function boot(): void
    {
        // The policy has no separate rule for looking, and only the people who can add get this page.
        Gate::authorize('create', Category::class);
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['search', 'status', 'sort'], true)) {
            $this->resetPage();
            $this->reset('picked');
        }
    }

    public function choose(int $id): void
    {
        $this->chosen = (string) $this->category($id, 'update')->id;
        $this->reset('picked', 'details', 'search');
        $this->resetPage();
    }

    public function moveUp(int $id): void
    {
        Categories::move($this->category($id, 'update'), -1);
    }

    public function moveDown(int $id): void
    {
        Categories::move($this->category($id, 'update'), 1);
    }

    /** Without an id: the top categories. */
    public function sortCategories(?int $id = null, string $by = 'name', bool $descending = false): void
    {
        abort_unless(in_array($by, ['name', 'idnumber'], true), 422);

        if ($id !== null) {
            $this->category($id, 'update');
        }

        Categories::sort($id, $by, $descending);
        Flux::toast(variant: 'success', text: __('Categories sorted.'));
    }

    public function hideCategory(int $id): void
    {
        Categories::setVisible($this->category($id, 'update'), false);
        Flux::toast(text: __('Category hidden. Students cannot see its courses.'));
    }

    public function showCategory(int $id): void
    {
        Categories::setVisible($this->category($id, 'update'), true);
        Flux::toast(variant: 'success', text: __('Category shown.'));
    }

    public function askDelete(int $id): void
    {
        $this->deleting = $this->category($id, 'delete')->id;
        $this->reset('deleteInto');
        $this->resetValidation();
        Flux::modal('delete-category')->show();
    }

    public function deleteCategory(): void
    {
        $category = $this->category((int) $this->deleting, 'delete');
        $this->validate(['deleteInto' => ['nullable', 'integer', 'exists:categories,id']], attributes: ['deleteInto' => __('category')]);

        Categories::delete($category, $this->deleteInto === '' ? null : Category::findOrFail((int) $this->deleteInto));

        if ($this->chosen === (string) $category->id) {
            $this->reset('chosen');
        }

        $this->reset('deleting', 'deleteInto');
        Flux::modal('delete-category')->close();
        Flux::toast(variant: 'success', text: __('Category deleted.'));
    }

    public function showDetails(int $id): void
    {
        $this->details = (string) $this->course($id, 'update')->id;
    }

    public function hideCourse(int $id): void
    {
        // Taking the mark away too, or showing the category would bring it back against this person's wish.
        $this->change($this->course($id, 'update'), ['is_published' => false, 'hidden_by_category' => false]);
        Flux::toast(text: __('Course hidden from students.'));
    }

    public function showCourse(int $id): void
    {
        $course = $this->course($id, 'update');
        $this->change($course, ['is_published' => true]);

        if (! $course->is_published) {
            Flux::toast(variant: 'warning', text: __('Its category is hidden. The course shows as soon as the category does.'));

            return;
        }

        Enrolments::tellWaitingStudents($course);
        Flux::toast(variant: 'success', text: __('Course shown to students.'));
    }

    public function deleteCourse(int $id): void
    {
        $course = $this->course($id, 'delete');
        $course->delete();
        Audit::log('course.deleted', $course, $course, ['title' => $course->title]);
        $this->reset('details', 'picked');
        Flux::toast(variant: 'success', text: __('Course deleted. Choose Deleted in the Status list to bring it back.'));
    }

    public function restoreCourse(int $id): void
    {
        $course = Course::onlyTrashed()->findOrFail($id);
        Gate::authorize('restore', $course);

        $course->restore();
        Audit::log('course.restored', $course, $course, ['title' => $course->title]);
        Flux::toast(variant: 'success', text: __('Course brought back.'));
    }

    public function moveCourses(): void
    {
        $this->validate([
            'picked' => ['required', 'array', 'max:200'],
            'picked.*' => ['integer'],
            'moveTo' => ['required', 'integer', 'exists:categories,id'],
        ], ['picked.required' => __('Select at least one course.')], ['moveTo' => __('category')]);

        DB::transaction(fn () => Course::whereIn('id', $this->picked)->get()->each(function (Course $course): void {
            Gate::authorize('update', $course);
            $this->change($course, ['category_id' => (int) $this->moveTo]);
        }));

        $this->reset('picked', 'moveTo');
        Flux::toast(variant: 'success', text: __('Courses moved.'));
    }

    public function render(): View
    {
        $tree = Categories::tree();
        $category = $tree->pluck('category')->firstWhere('id', (int) $this->chosen) ?? $tree->first()['category'] ?? null;
        $everywhere = $this->parts === 'courses' || $this->search !== '';

        return view('livewire.admin.category-manager', [
            'tree' => $tree,
            'names' => Categories::options(),
            'category' => $category,
            'everywhere' => $everywhere,
            'courses' => Course::query()
                ->when(! $everywhere, fn (Builder $query) => $query->where('category_id', $category?->id))
                ->when($this->search !== '', fn (Builder $query) => $query->where(fn (Builder $match) => $match
                    ->whereLike('title', "%{$this->search}%")->orWhereLike('code', "%{$this->search}%")->orWhereLike('id_number', "%{$this->search}%")))
                ->when($this->status !== '', fn (Builder $query) => match ($this->status) {
                    'deleted' => $query->onlyTrashed(),
                    'hidden' => $query->where('is_published', false),
                    default => $query->where('is_published', true),
                })
                ->orderBy($sort = self::SORTS[$this->sort] ?? 'title', $sort === 'created_at' ? 'desc' : 'asc')->orderBy('id')
                ->paginate(20),
            'course' => $this->details === '' ? null : Course::with('category')
                ->withCount(['sections', 'activities', 'enrolments' => fn (Builder $enrolments) => $enrolments->whereNull('ended_at')])
                ->find((int) $this->details),
            'doomed' => $tree->pluck('category')->firstWhere('id', $this->deleting),
        ])->layoutData(['wide' => true]);
    }

    /** @param  array<string, mixed>  $values */
    private function change(Course $course, array $values): void
    {
        $old = $course->only(array_keys($values));

        if ($course->fill($values)->isDirty()) {
            $course->save();
            Audit::log('course.updated', $course, $course, [
                'changed' => array_keys($values), 'old' => $old, 'new' => $course->only(array_keys($values)),
            ]);
        }
    }

    private function category(int $id, string $ability): Category
    {
        $category = Category::findOrFail($id);
        Gate::authorize($ability, $category);

        return $category;
    }

    private function course(int $id, string $ability): Course
    {
        $course = Course::findOrFail($id);
        Gate::authorize($ability, $course);

        return $course;
    }
}
