<?php

namespace App\Livewire\Grades;

use App\Files\AllowedFile;
use App\Grades\GradeBook;
use App\Grades\ImportGrades;
use App\Models\GradeItem;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\WithFileUploads;

/** Grades from a CSV file: choose the file, say what each column holds, save. */
class Import extends GradebookPage
{
    use WithFileUploads;

    public $file = null;

    /** @var list<string> what each column holds: "email", "item-1", "feedback-1", "new" or empty */
    public array $map = [];

    #[Locked]
    public bool $mapping = false;

    /** Also change grades that were typed in the gradebook. */
    public bool $replace = false;

    /** @var ?array{saved: int, locked: int, overridden: int} */
    #[Locked]
    public ?array $result = null;

    protected function allow(): void
    {
        $this->authorize('create', [GradeItem::class, $this->course]);
    }

    public function readFile(): void
    {
        $this->checkFile();
        [$head] = ImportGrades::read($this->file->getRealPath());

        $this->map = ImportGrades::guess($head, $this->targets());
        $this->mapping = true;
        $this->result = null;
    }

    public function save(): void
    {
        abort_unless($this->mapping, 404);
        $this->checkFile();
        [$head, $rows] = ImportGrades::read($this->file->getRealPath());

        $this->result = ImportGrades::run($this->course, Auth::user(), $rows, array_map(strval(...), array_slice($this->map, 0, count($head))), $head, $this->replace);
        $this->reset('file', 'map', 'mapping', 'replace');
    }

    public function startAgain(): void
    {
        $this->resetValidation();
        $this->reset('file', 'map', 'mapping', 'replace', 'result');
    }

    public function render(): View
    {
        [$head, $rows] = $this->mapping && $this->file ? ImportGrades::read($this->file->getRealPath()) : [[], []];

        return $this->page('livewire.grades.import', __('Import'), [
            'head' => $head,
            'preview' => array_slice($rows, 0, 5, true),
            'count' => count($rows),
            'targets' => $this->targets(),
        ]);
    }

    /** Checked on every step, because the browser can swap the file between them. */
    private function checkFile(): void
    {
        $this->validate(['file' => ['required', 'file', 'extensions:csv,txt', 'max:2048', new AllowedFile]]);
    }

    /** @return Collection<int, GradeItem> */
    private function targets(): Collection
    {
        return GradeBook::items([$this->course->id])->get()->where('type', '!=', 'none')->values();
    }
}
