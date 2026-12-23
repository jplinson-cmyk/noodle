<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\Scales;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Scale;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;

/** The "Grade item" dialog and its menu actions, for the grader report and the setup page. */
trait EditsGradeItems
{
    /** Null while a manual item is being added. */
    #[Locked]
    public ?int $itemId = null;

    public string $title = '';

    public string $info = '';

    public string $id_number = '';

    public string $type = 'value';

    public string $scale_id = '';

    public string $max_points = '';

    public string $min_points = '0';

    public string $pass_points = '';

    public string $weight = '';

    public bool $extra_credit = false;

    public string $category_id = '';

    public string $display = '';

    public string $decimals = '';

    public bool $is_visible = true;

    public string $hidden_until = '';

    public bool $is_locked = false;

    public string $lock_after = '';

    public function newItem(): void
    {
        $this->authorize('create', [GradeItem::class, $this->course]);

        $this->resetValidation();
        $this->reset('itemId', 'title', 'info', 'min_points', 'id_number', 'type', 'scale_id', 'pass_points', 'weight', 'extra_credit', 'category_id',
            'display', 'decimals', 'is_visible', 'hidden_until', 'is_locked', 'lock_after');
        $this->max_points = '100';

        $this->modal('grade-item')->show();
    }

    public function editItem(int $itemId): void
    {
        $item = $this->item($itemId);
        $this->authorize('update', $item);

        $this->resetValidation();
        $this->itemId = $item->id;
        $this->title = $item->displayTitle();
        $this->is_visible = $item->is_visible;
        $this->is_locked = $item->locked;
        $this->extra_credit = $item->extra_credit;
        $this->hidden_until = (string) LocalTime::forInput($item->hidden_until);
        $this->lock_after = (string) LocalTime::forInput($item->lock_after);

        foreach (['info', 'id_number', 'type', 'scale_id', 'category_id', 'display', 'decimals'] as $field) {
            $this->$field = (string) $item->$field;
        }

        foreach (['min_points', 'max_points', 'pass_points', 'weight'] as $field) {
            $this->$field = $item->$field === null ? '' : (string) (float) $item->$field;
        }

        $this->modal('grade-item')->show();
    }

    public function saveItem(): void
    {
        $item = $this->itemId === null ? null : $this->item($this->itemId);
        $item ? $this->authorize('update', $item) : $this->authorize('create', [GradeItem::class, $this->course]);

        foreach (['title', 'info', 'id_number', 'min_points', 'max_points', 'pass_points', 'weight'] as $field) {
            $this->$field = trim($this->$field);
        }

        $this->min_points = $this->type === 'value' && $this->min_points !== '' ? $this->min_points : '0';

        $data = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'info' => ['nullable', 'string', 'max:2000'],
            'id_number' => ['nullable', 'string', 'max:100'],
            'type' => ['required', Rule::in(['value', 'scale', 'text', 'none'])],
            'scale_id' => ['nullable', 'required_if:type,scale', Rule::in(Scale::for($this->course)->pluck('id'))],
            'max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:100000'],
            'min_points' => ['required', 'numeric', 'decimal:0,2', 'min:-100000', 'lt:max_points'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'gte:min_points', Rule::when($this->type !== 'scale', 'lte:max_points')],
            'weight' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'max:100000'],
            'extra_credit' => ['boolean'],
            'category_id' => ['nullable', Rule::in($this->course->gradeCategories()->pluck('id'))],
            'display' => ['nullable', Rule::in(array_keys(Scales::displays()))],
            'decimals' => ['nullable', 'integer', 'between:0,5'],
            'is_visible' => ['boolean'],
            'hidden_until' => ['nullable', 'date'],
            'is_locked' => ['boolean'],
            'lock_after' => ['nullable', 'date'],
        ], attributes: [
            'max_points' => __('maximum'),
            'min_points' => __('minimum'),
            'pass_points' => __('pass mark'),
            'scale_id' => __('scale'),
            'category_id' => __('category'),
            'hidden_until' => __('hidden until'),
            'lock_after' => __('lock after'),
        ]);

        $data = array_map(fn (mixed $value) => $value === '' ? null : $value, $data);
        $data['hidden_until'] = $data['is_visible'] ? null : LocalTime::toUtc($data['hidden_until']);
        $data['lock_after'] = LocalTime::toUtc($data['lock_after']);
        $data['locked'] = $data['is_locked'];
        unset($data['is_locked']);

        if ($item?->activity_id) {
            unset($data['title'], $data['type'], $data['scale_id'], $data['min_points']); // The activity decides these.
        }

        $item ? GradeBook::updateItem($item, $data) : GradeBook::addManualItem($this->course, $data);

        $this->modal('grade-item')->close();
        Flux::toast(variant: 'success', text: __('Grade item saved.'));
    }

    public function setReleased(int $itemId, bool $released): void
    {
        $item = $this->item($itemId);
        $this->authorize('update', $item);

        GradeBook::hide($item, ! $released);

        Flux::toast(variant: 'success', text: $released ? __('Marks released.') : __('Marks hidden from students.'));
    }

    public function setLocked(int $itemId, bool $locked): void
    {
        $item = $this->item($itemId);
        $this->authorize('update', $item);

        GradeBook::lock($item, $locked);

        Flux::toast(variant: 'success', text: $locked ? __('Grades locked.') : __('Grades unlocked.'));
    }

    /** Only manual items: the others go when their activity is deleted. */
    public function deleteItem(int $itemId): void
    {
        $item = $this->item($itemId);
        $this->authorize('delete', $item);
        abort_if($item->activity_id !== null, 404);

        GradeBook::deleteManualItem($item);

        Flux::toast(text: __('Grade item deleted.'));
    }

    protected function category(int $id): GradeCategory
    {
        return $this->course->gradeCategories()->whereNotNull('parent_id')->findOrFail($id);
    }
}
