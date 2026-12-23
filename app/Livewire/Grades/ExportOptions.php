<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Models\Course;
use App\Models\GradeItem;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;

/** Builds the address of the download, which App\Grades\ExportGrades checks and answers. */
class ExportOptions extends GradebookPage
{
    /** @var list<string> */
    public array $items = [];

    public string $display = 'real';

    public string $decimals = '2';

    public bool $feedback = false;

    public string $separator = 'comma';

    public function mount(Course $course): void
    {
        parent::mount($course);
        $this->items = $this->exportable()->map(fn (GradeItem $item) => (string) $item->id)->all();
    }

    public function render(): View
    {
        $items = $this->exportable();

        return $this->page('livewire.grades.export', __('Export'), [
            'choices' => $items,
            'url' => route('grades.export', [
                $this->course,
                'items' => array_values($this->items),
                'display' => $this->display,
                'decimals' => $this->decimals,
                'feedback' => (int) $this->feedback,
                'separator' => $this->separator,
                ...array_filter(['group' => $this->group]),
            ]),
        ]);
    }

    /** @return Collection<int, GradeItem> */
    private function exportable(): Collection
    {
        return GradeBook::items([$this->course->id])->get()->where('type', '!=', 'none')->values();
    }
}
