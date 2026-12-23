<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Livewire\Quizzes\Authoring\Concerns\WorksInBank;
use App\Models\QuestionCategory;
use App\Quizzes\Authoring\Bank;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The folders of the question bank. */
class BankCategories extends Component
{
    use WorksInBank;

    /** Null = the form adds a new one. */
    #[Locked]
    public ?int $editing = null;

    public string|int $parent_id = '';

    public string $name = '';

    public string $info = '';

    public string $id_number = '';

    /** The category about to be deleted, and where its questions go. */
    #[Locked]
    public ?int $deleting = null;

    public string|int $target = '';

    #[Locked]
    public string $status = '';

    public function edit(int $id): void
    {
        $category = $this->category($id);

        $this->resetValidation();
        $this->editing = $category->id;
        $this->parent_id = $category->parent_id ?? '';
        $this->name = $category->name;
        $this->info = $category->info ?? '';
        $this->id_number = $category->id_number ?? '';
        $this->js("document.getElementById('category-name')?.focus()");
    }

    public function cancel(): void
    {
        $this->reset('editing', 'parent_id', 'name', 'info', 'id_number');
        $this->resetValidation();
    }

    public function save(): void
    {
        $valid = $this->validate([
            // A category cannot go inside itself or anything below it.
            'parent_id' => ['nullable', 'integer', Rule::exists('question_categories', 'id')->where('course_id', $this->course->id),
                Rule::notIn($this->editing ? Bank::withChildren($this->course->id, $this->editing) : [])],
            'name' => ['required', 'string', 'max:200'],
            'info' => ['nullable', 'string', 'max:10000'],
            'id_number' => ['nullable', 'string', 'max:100'],
        ], ['parent_id.not_in' => __('A category cannot go inside itself.')], ['parent_id' => __('parent category'), 'id_number' => __('ID number')]);

        $category = $this->editing ? $this->category($this->editing) : new QuestionCategory(['course_id' => $this->course->id]);
        $parent = $valid['parent_id'] ?: null;

        if (! $category->exists || $category->parent_id !== $parent) {
            $category->position = (int) QuestionCategory::where('course_id', $this->course->id)->where('parent_id', $parent)->max('position') + 1;
        }

        $category->fill(['parent_id' => $parent, 'name' => trim($valid['name']), 'info' => $valid['info'] ?: null, 'id_number' => $valid['id_number'] ?: null])->save();

        $this->status = $this->editing ? __('Category saved.') : __('Category added.');
        $this->cancel();
    }

    public function move(int $id, int $by): void
    {
        $category = $this->category($id);
        $ids = QuestionCategory::where('course_id', $this->course->id)->where('parent_id', $category->parent_id)
            ->orderBy('position')->orderBy('name')->orderBy('id')->pluck('id')->all();
        $from = array_search($id, $ids, true);
        $to = max(0, min(count($ids) - 1, $from + ($by <=> 0)));

        array_splice($ids, $from, 1);
        array_splice($ids, $to, 0, [$id]);

        foreach ($ids as $index => $one) {
            QuestionCategory::whereKey($one)->update(['position' => $index + 1]);
        }

        $this->status = __(':category moved.', ['category' => $category->name]);
        $this->js("document.getElementById('".($by < 0 ? 'up' : 'down')."-{$id}')?.focus()");
    }

    public function askDelete(int $id): void
    {
        $this->deleting = $this->category($id)->id;
        $this->target = '';
        $this->resetValidation();
        Flux::modal('delete-category')->show();
    }

    public function delete(): void
    {
        $category = $this->category($this->deleting);
        $this->validate(['target' => ['required', 'integer', Rule::notIn([$category->id])]], [
            'target.required' => __('Choose where its questions go.'), 'target.not_in' => __('Choose another category.'),
        ]);

        Bank::deleteCategory($category, $this->category($this->target));
        Flux::modal('delete-category')->close();

        if ($this->editing === $category->id) {
            $this->cancel();
        }

        $this->reset('deleting', 'target');
        $this->status = __('Category deleted.');
    }

    public function render(): View
    {
        $categories = Bank::tree($this->course);

        return view('livewire.quizzes.authoring.bank-categories', [
            'tabs' => $this->bankTabs(),
            'categories' => $categories,
            'parents' => $this->editing ? $categories->whereNotIn('id', Bank::withChildren($this->course->id, $this->editing)) : $categories,
            'doomed' => $categories->firstWhere('id', $this->deleting),
        ])->title(__('Question categories'))->layoutData(['course' => $this->course]);
    }
}
