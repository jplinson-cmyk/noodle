<?php

namespace App\Livewire\Grades;

use App\Enums\Aggregation;
use App\Grades\GradeBook;
use App\Grades\Scales;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;

/** Gradebook setup: the tree of categories and items, their weights, and how each category adds up. */
class Setup extends GradebookPage
{
    use EditsGradeItems {
        saveItem as private storeItem;
    }

    /** @var array<string, string> typed weights, keyed "item-1" or "category-1"; empty means worked out */
    public array $weights = [];

    /** @var list<string> ticked rows, keyed the same way */
    public array $selected = [];

    public string $moveTo = '';

    /** The category in the dialog: null while adding, 0 for the course total. */
    #[Locked]
    public ?int $categoryId = null;

    /** @var array<string, mixed> */
    public array $form = [];

    protected function allow(): void
    {
        $this->authorize('create', [GradeItem::class, $this->course]);
    }

    public function saveWeights(): void
    {
        $this->validate(['weights.*' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'max:100000']], attributes: ['weights.*' => __('weight')]);

        foreach (GradeBook::tree($this->course)->rows() as ['kind' => $kind, 'node' => $node]) {
            $key = $kind.'-'.$node->id;
            $new = $this->number($this->weights[$key] ?? null);

            if ($kind !== 'total' && isset($this->weights[$key]) && $new !== $this->number($node->weight)) {
                $node instanceof GradeItem ? GradeBook::updateItem($node, ['weight' => $new]) : GradeBook::saveCategory($this->course, ['weight' => $new], $node);
            }
        }

        $this->weights = [];
        Flux::toast(variant: 'success', text: __('Weights saved.'));
    }

    public function saveItem(): void
    {
        $this->storeItem();
        unset($this->weights['item-'.$this->itemId]); // The dialog's weight is newer than the one in the table.
    }

    /** One place up (-1) or down (1) among the rows of the same category. */
    public function step(string $key, int $by): void
    {
        $node = $this->node($key);
        $tree = GradeBook::tree($this->course);
        $parentId = $node instanceof GradeItem ? $node->category_id : $node->parent_id;
        $siblings = $tree->children($this->course->gradeCategories->find($parentId));
        $place = collect($siblings)->search(fn ($other) => $other->is($node));

        GradeBook::move($node, $parentId, max(0, $place + ($by < 0 ? -1 : 1)));
    }

    public function moveSelected(): void
    {
        $this->resetValidation();
        $parent = $this->moveTo === '' ? null : $this->category((int) $this->moveTo);

        if ($this->selected === []) {
            throw ValidationException::withMessages(['moveTo' => __('Tick the rows to move first.')]);
        }

        try {
            foreach ($this->selected as $key) {
                GradeBook::move($this->node($key), $parent?->id);
            }
        } catch (ValidationException) {
            throw ValidationException::withMessages(['moveTo' => __('A category cannot go inside itself.')]);
        }

        $this->reset('selected', 'moveTo');
        Flux::toast(variant: 'success', text: __('Moved.'));
    }

    public function newCategory(): void
    {
        $this->fillForm(null, new GradeCategory);
    }

    /** 0 is the course total. */
    public function editCategory(int $id): void
    {
        $this->fillForm($id, $id === 0 ? GradeBook::tree($this->course)->root : $this->category($id));
    }

    public function saveCategory(): void
    {
        $isRoot = $this->categoryId === 0;
        $category = match ($this->categoryId) {
            null => null,
            0 => GradeBook::tree($this->course)->root,
            default => $this->category($this->categoryId),
        };

        $this->form['min_points'] = trim((string) ($this->form['min_points'] ?? '')) ?: '0';
        $natural = ($this->form['aggregation'] ?? null) === Aggregation::Natural->value;

        $data = $this->validate([
            'form.name' => $isRoot ? ['nullable'] : ['required', 'string', 'max:200'],
            'form.aggregation' => ['required', Rule::enum(Aggregation::class)],
            'form.exclude_empty' => ['boolean'],
            'form.drop_lowest' => ['required', 'integer', 'between:0,100'],
            'form.keep_highest' => ['required', 'integer', 'between:0,100'],
            'form.max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:100000'],
            'form.min_points' => ['required', 'numeric', 'decimal:0,2', 'min:-100000', 'lt:form.max_points'],
            'form.pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'max:100000', Rule::when(! $natural, ['gte:form.min_points', 'lte:form.max_points'], 'min:0')],
            'form.is_visible' => ['boolean'],
            'form.hidden_until' => ['nullable', 'date'],
            'form.locked' => ['boolean'],
            'form.hides_partial_total' => ['boolean'],
            'form.weight' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'max:100000'],
            'form.extra_credit' => ['boolean'],
            'form.parent_id' => ['nullable', Rule::in($this->course->gradeCategories()->pluck('id'))],
            'form.display' => ['nullable', Rule::in(array_keys(Scales::displays()))],
            'form.decimals' => ['nullable', 'integer', 'between:0,5'],
        ], attributes: [
            'form.name' => __('category name'),
            'form.max_points' => __('maximum'),
            'form.min_points' => __('minimum'),
            'form.pass_points' => __('grade to pass'),
            'form.hidden_until' => __('hidden until'),
            'form.drop_lowest' => __('drop the lowest'),
            'form.keep_highest' => __('keep the highest'),
            'form.weight' => __('weight'),
            'form.parent_id' => __('parent category'),
        ])['form'];

        $data['hidden_until'] = $data['is_visible'] ? null : LocalTime::toUtc($data['hidden_until']);

        try {
            GradeBook::saveCategory($this->course, array_map(fn (mixed $value) => $value === '' ? null : $value, $data), $category);
        } catch (ValidationException) {
            throw ValidationException::withMessages(['form.parent_id' => __('A category cannot go inside itself.')]);
        }

        unset($this->weights['category-'.$this->categoryId]);
        $this->modal('grade-category')->close();
        Flux::toast(variant: 'success', text: $isRoot ? __('Course total saved.') : __('Category saved.'));
    }

    public function deleteCategory(int $id): void
    {
        GradeBook::deleteCategory($this->category($id));

        Flux::toast(text: __('Category deleted. What was inside moved up.'));
    }

    public function setCategoryHidden(int $id, bool $hidden): void
    {
        GradeBook::hide($this->category($id), $hidden);
    }

    public function setCategoryLocked(int $id, bool $locked): void
    {
        GradeBook::lock($this->category($id), $locked);
    }

    public function render(): View
    {
        $tree = GradeBook::tree($this->course);
        $typed = $this->weights;
        $this->weights = [];

        foreach ($tree->rows() as ['kind' => $kind, 'node' => $node]) {
            if ($kind !== 'total') {
                $key = $kind.'-'.$node->id;
                $this->weights[$key] = $typed[$key] ?? ($node->weight === null ? '' : (string) (float) $node->weight);
            }
        }

        return $this->page('livewire.grades.setup', __('Gradebook setup'), [
            'tree' => $tree,
            'computed' => $tree->weights(),
            'maximums' => $tree->totals(collect())['categories'],
            'editedItem' => $this->itemId === null ? null : $this->item($this->itemId),
        ]);
    }

    private function fillForm(?int $id, GradeCategory $category): void
    {
        $this->resetValidation();
        $this->categoryId = $id;
        $this->form = [
            'name' => (string) $category->name,
            'aggregation' => $category->aggregation->value,
            'exclude_empty' => $category->exclude_empty,
            'drop_lowest' => (string) $category->drop_lowest,
            'keep_highest' => (string) $category->keep_highest,
            'max_points' => (string) (float) $category->max_points,
            'min_points' => (string) (float) $category->min_points,
            'pass_points' => $category->pass_points === null ? '' : (string) (float) $category->pass_points,
            'is_visible' => $category->is_visible,
            'hidden_until' => (string) LocalTime::forInput($category->hidden_until),
            'locked' => $category->locked,
            'hides_partial_total' => $category->hides_partial_total,
            'weight' => $category->weight === null ? '' : (string) (float) $category->weight,
            'extra_credit' => $category->extra_credit,
            'parent_id' => (string) $this->course->gradeCategories()->whereNotNull('parent_id')->find($category->parent_id)?->id,
            'display' => (string) $category->display,
            'decimals' => (string) $category->decimals,
        ];

        $this->modal('grade-category')->show();
    }

    private function node(string $key): GradeItem|GradeCategory
    {
        [$kind, $id] = explode('-', $key.'-');

        return $kind === 'item' ? $this->item((int) $id) : $this->category((int) $id);
    }
}
