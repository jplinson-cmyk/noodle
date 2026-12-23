<?php

namespace App\Livewire\Grades;

use App\Audit\Audit;
use App\Grades\Scales;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\GradeLetter;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The grade letters of one course, or the site defaults when opened without a course. */
class LetterList extends Component
{
    #[Locked]
    public ?Course $course = null;

    /** The course uses its own letters. Always on for the site. */
    public bool $own = false;

    /** @var list<array{letter: string, lower: string}> */
    public array $rows = [];

    public function mount(?Course $course = null): void
    {
        $this->course = $course?->exists ? $course : null;
        $this->allow();
        $this->load();
    }

    public function hydrate(): void
    {
        $this->allow();
    }

    public function addRow(): void
    {
        $this->rows[] = ['letter' => '', 'lower' => ''];
    }

    public function removeRow(int $index): void
    {
        unset($this->rows[$index]);
        $this->rows = array_values($this->rows);
    }

    public function save(): void
    {
        if (! $this->own) {
            $this->store([]);
            $this->load();
            Flux::toast(variant: 'success', text: __('This course uses the site letters.'));

            return;
        }

        $this->rows = array_values(array_filter($this->rows, fn (array $row) => trim($row['letter'].$row['lower']) !== ''));
        $this->validate([
            'rows' => ['required', 'array', 'max:50'],
            'rows.*.letter' => ['required', 'string', 'max:20', 'distinct'],
            'rows.*.lower' => ['required', 'numeric', 'decimal:0,2', 'between:0,100', 'distinct'],
        ], attributes: ['rows.*.letter' => __('letter'), 'rows.*.lower' => __('lowest percentage')]);

        if (! collect($this->rows)->contains(fn (array $row) => (float) $row['lower'] === 0.0)) {
            throw ValidationException::withMessages(['rows' => __('One letter has to start at 0, so every grade gets a letter.')]);
        }

        $this->store($this->rows);
        $this->load();
        Flux::toast(variant: 'success', text: __('Grade letters saved.'));
    }

    public function render(): View
    {
        return view('livewire.grades.letters', ['heading' => __('Grade letters')])
            ->title(__('Grade letters'))->layoutData(['course' => $this->course]);
    }

    private function load(): void
    {
        $own = GradeLetter::where('course_id', $this->course?->id)->orderByDesc('lower_percent')->get();
        $this->own = $this->course === null || $own->isNotEmpty();
        $this->rows = ($own->isNotEmpty() ? $own : Scales::siteLetters())
            ->map(fn (GradeLetter $letter) => ['letter' => $letter->letter, 'lower' => (string) (float) $letter->lower_percent])->all();
    }

    /** @param  list<array{letter: string, lower: string}>  $rows */
    private function store(array $rows): void
    {
        DB::transaction(function () use ($rows) {
            GradeLetter::where('course_id', $this->course?->id)->delete();

            foreach ($rows as $row) {
                GradeLetter::create(['course_id' => $this->course?->id, 'letter' => trim($row['letter']), 'lower_percent' => $row['lower']]);
            }

            Audit::log('letters.changed', $this->course, $this->course, ['letters' => array_column($rows, 'lower', 'letter')]);
        });
    }

    private function allow(): void
    {
        $this->course
            ? $this->authorize('create', [GradeItem::class, $this->course])
            : abort_unless(Auth::user()->isAdmin(), 403);
    }
}
