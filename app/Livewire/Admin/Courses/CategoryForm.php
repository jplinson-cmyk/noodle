<?php

namespace App\Livewire\Admin\Courses;

use App\Courses\Categories;
use App\Models\Category;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Add a category, or edit one. */
class CategoryForm extends Component
{
    #[Locked]
    public ?Category $category = null;

    public string $parent = '';

    public string $name = '';

    public ?string $idnumber = '';

    public ?string $description = '';

    public function mount(?Category $category = null): void
    {
        if ($category?->exists) {
            $this->category = $category;
            $this->fill([...$category->only('name', 'idnumber', 'description'), 'parent' => (string) $category->parent_id]);
        } else {
            $this->category = null;
            $this->parent = (string) (Category::find(request()->integer('parent'))?->id ?? '');
        }

        $this->check();
    }

    public function hydrate(): void
    {
        $this->check();
    }

    public function save(): void
    {
        $this->check();

        $valid = $this->validate([
            'parent' => ['nullable', 'integer', 'exists:categories,id'],
            'name' => ['required', 'string', 'max:150'],
            'idnumber' => ['nullable', 'string', 'max:100', Rule::unique('categories', 'idnumber')->ignore($this->category)],
            'description' => ['nullable', 'string', 'max:20000'],
        ], ['idnumber.unique' => __('Another category uses this ID number.')], ['parent' => __('parent category'), 'idnumber' => __('ID number')]);

        $category = Categories::save($this->category ?? new Category, [
            'parent_id' => $this->parent === '' ? null : (int) $valid['parent'],
            'name' => trim($valid['name']),
            'idnumber' => $valid['idnumber'] ?: null,
            'description' => $valid['description'] ?: null,
        ]);

        session()->flash('status', $this->category ? __('Category saved.') : __('Category added.'));
        $this->redirectRoute('admin.courses', ['category' => $category->id], navigate: true);
    }

    public function render(): View
    {
        $inside = $this->category ? Categories::within($this->category->id) : [];

        return view('livewire.admin.courses.category-form', [
            'parents' => array_diff_key(Categories::options(), array_flip($inside)),
        ])->title($this->category ? __('Edit category') : __('Add a category'));
    }

    private function check(): void
    {
        $this->category ? Gate::authorize('update', $this->category) : Gate::authorize('create', Category::class);
    }
}
