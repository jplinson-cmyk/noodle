<?php

namespace App\Livewire\Assignments;

use App\Assignments\AdvancedGrading;
use App\Assignments\Roster;
use App\Assignments\Row;
use App\Assignments\Submissions;
use App\Assignments\WorkflowState;
use App\Enums\SubmissionStatus;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\GradeItem;
use App\Models\GradingForm;
use App\Models\GradingResult;
use App\Models\Submission;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/**
 * The full-screen grader. It opens with one sent version, or with a student, who may have sent nothing.
 */
class MarkSubmission extends Component
{
    use WithFileUploads;

    /** The version on screen. Null when this student has sent nothing. */
    #[Locked]
    public ?Submission $submission = null;

    #[Locked]
    public ?Activity $activity = null;

    /** The student: a row key of the Roster, so never a user id while names are hidden. */
    #[Locked]
    public string $participant = '';

    /** The student has left the course, so the grader lists everybody who ever took it. */
    #[Locked]
    public bool $left = false;

    /** Which students the arrows go through: one of SubmissionList::FILTERS. */
    #[Url(except: 'all')]
    public string $show = 'all';

    public string $points = '';

    public string $feedback = '';

    /** @var array<TemporaryUploadedFile> */
    public array $uploads = [];

    /** What was picked in the rubric or guide, by criterion id. */
    public array $picks = [];

    public string $state = '';

    public string $markerId = '';

    public bool $wholeGroup = true;

    public string $note = '';

    public string $until = '';

    public function mount(): void
    {
        // Drafts are private to the student, so for staff they do not exist.
        abort_if($this->submission?->status === SubmissionStatus::Draft, 404);

        if ($this->submission) {
            $this->authorize('view', $this->submission);
            $this->activity = $this->submission->activity;
        }

        abort_if($this->activity?->type !== 'assignment' || $this->activity->course === null, 404);
        $this->authorize('view', $this->activity);
        $this->authorize('viewGradebook', $this->activity->course);

        if ($this->submission) {
            $this->authorize('mark', $this->submission);
        }

        if (! $this->findStudent()) {
            $this->left = true;
            unset($this->rows);
            abort_unless($this->findStudent(), 404);
        }

        if (! $this->submission) {
            // The roster leaves the text out, so the work is read again in full.
            $this->submission = $this->rows->get($this->participant)?->sent?->fresh();
        }

        $this->authorize('mark', $this->work());
        $this->fillIn();
    }

    /** Runs on every later request, so staff who leave the course lose the work at once. */
    public function hydrate(): void
    {
        abort_if($this->activity->trashed(), 404);
        $this->authorize('mark', $this->work());
    }

    public function save(bool $next = false): void
    {
        $this->authorize('mark', $this->work());
        $assignment = $this->activity->assignment;
        $form = $this->form;
        $states = $this->states();

        $this->validate([
            'points' => [
                $this->takesPoints() && ! $form && ! $assignment->workflow && ! $this->frozen() ? 'required' : 'nullable',
                'numeric', $this->item->type === 'scale' ? 'integer' : 'decimal:0,2',
                'min:'.($this->item->type === 'scale' ? 1 : 0), 'max:'.(float) $this->item->max_points,
            ],
            'feedback' => ['nullable', 'string', 'max:50000'],
            'uploads' => ['array', 'max:'.($assignment->feedback_files ? 5 : 0)],
            'uploads.*' => [new AllowedFile],
            'state' => $assignment->workflow && ! $this->frozen() ? ['required', Rule::enum(WorkflowState::class)->only($states)] : [],
            'picks' => ['array'],
            'picks.*' => ['array'],
            'picks.*.comment' => ['nullable', 'string', 'max:5000'],
            'markerId' => ['nullable', Rule::in($this->markers()->modelKeys())],
        ], attributes: ['points' => __('mark'), 'state' => __('marking state'), 'markerId' => __('marker')]);

        [$points, $results] = $form && ! $this->frozen() && ! $this->skipsForm()
            ? AdvancedGrading::work($form, $this->picks, (float) $this->item->max_points)
            : [is_numeric($this->points) && ! $form && $this->takesPoints() ? (float) $this->points : null, []];

        DB::transaction(function () use ($assignment, $points, $results) {
            $work = $this->submission ?? Submissions::currentOrNew($this->activity, $this->row()->student);

            if (! $this->frozen()) {
                $state = $assignment->workflow ? WorkflowState::from($this->state) : null;
                $only = $work->group_id && ! $this->wholeGroup && $work->markIsFree() ? $this->row()->student : null;

                // A mark must be out of the gradebook before it changes, unless it stays released.
                if ($state && $state !== WorkflowState::Released) {
                    Submissions::setState($work, $state, auth()->user());
                }

                // Changing only the state of unmarked work does not mark it.
                if ($points !== null || filled($this->feedback) || $this->uploads || $this->row()->markedAt() !== null) {
                    Submissions::mark($work, auth()->user(), $points, $assignment->feedback_comments ? $this->feedback : null, $this->uploads, $only);
                }

                AdvancedGrading::store($work, $results);

                if ($state === WorkflowState::Released) {
                    Submissions::setState($work, $state, auth()->user());
                }
            }

            if ($this->mayAllocate()) {
                Submissions::allocate($this->row()->current ?? $work, $this->markers()->find($this->markerId));
            }
        });

        $this->reset('uploads');
        $this->submission?->refresh();
        unset($this->rows);
        $message = match (true) {
            $this->row()->holds() => __('Saved. The student sees nothing until it is released.'),
            $this->item->is_visible => __('Mark saved and shown to the student.'),
            default => __('Mark saved. The student sees it after release.'),
        };

        if ($next) {
            session()->flash('status', $message);
            $this->redirect($this->next
                ? route('assignments.mark', $this->next)
                : route('assignments.submissions', $this->activity));

            return;
        }

        $this->fillIn();
        $this->dispatch('marks-saved');
        Flux::toast(variant: 'success', text: $message);
    }

    public function returnWork(): void
    {
        abort_if($this->submission === null, 404);
        $this->authorize('reopen', $this->submission);
        $this->validate([
            'note' => ['required', 'string', 'max:50000'],
            'until' => ['nullable', 'date'],
        ], ['note.required' => __('Say what the student should change.')], ['note' => __('feedback'), 'until' => __('new deadline')]);

        $until = LocalTime::toUtc($this->until);

        if ($until?->isPast()) {
            throw ValidationException::withMessages(['until' => __('Choose a time in the future.')]);
        }

        // Without a deadline that is still ahead, "one more try" would be a promise the student cannot use.
        if ($this->row()->dates->closes?->isPast() && ! ($until ?? $this->submission->extended_until)?->isFuture()) {
            throw ValidationException::withMessages(['until' => __('The assignment is closed, so choose a new deadline for this student.')]);
        }

        if ($this->activity->course->hasEnded()) {
            throw ValidationException::withMessages(['until' => __('The course has ended, so no more work can be handed in.')]);
        }

        Submissions::reopen($this->submission, $this->note, $until);

        $this->reset('note', 'until');
        $this->submission->refresh();
        unset($this->rows);
        Flux::modal('return-work')->close();
        Flux::toast(variant: 'success', text: __('Returned to the student for another try.'));
    }

    public function discardUpload(int $index): void
    {
        unset($this->uploads[$index]);
        $this->uploads = array_values($this->uploads);
        $this->resetValidation();
    }

    public function removeFile(int $fileId): void
    {
        $work = $this->work();
        $this->authorize('mark', $work);
        abort_if($this->frozen(), 403);

        FileStore::delete($work->files()->where('collection', 'feedback')->findOrFail($fileId));
        $this->submission?->unsetRelation('files');
        unset($this->rows);
    }

    /** @return Collection<string, Row> */
    #[Computed]
    public function rows(): Collection
    {
        return Roster::for($this->activity, auth()->user(), active: ! $this->left);
    }

    #[Computed]
    public function item(): GradeItem
    {
        return GradeBook::itemFor($this->activity);
    }

    #[Computed]
    public function form(): ?GradingForm
    {
        return $this->item->type === 'value' ? AdvancedGrading::activeForm($this->activity) : null;
    }

    /** The next work to mark after this one, starting again from the oldest at the end. */
    #[Computed]
    public function next(): ?Submission
    {
        $waiting = $this->rows
            ->filter(fn (Row $row) => $row->status() === 'to_mark' && ! $row->student->is(auth()->user()) && $row->sent->isNot($this->submission))
            ->map->sent->sortBy(fn (Submission $work) => [$work->submitted_at, $work->id]);

        return ($this->submission ? $waiting->first(fn (Submission $other) => [$other->submitted_at, $other->id] > [$this->submission->submitted_at, $this->submission->id]) : null)
            ?? $waiting->first();
    }

    /** Every version, newest first. The text of an unsent draft is never loaded. */
    #[Computed]
    public function versions(): Collection
    {
        return Submissions::versions($this->activity, $this->row()->student)
            ->with(['files' => fn ($q) => $q->where('collection', 'work')])
            ->where('status', '!=', SubmissionStatus::Draft)
            ->get()
            ->each->setRelation('activity', $this->activity);
    }

    public function render(): View
    {
        $row = $this->row();
        $others = $this->rows->filter(fn (Row $other) => ! $other->student->is(auth()->user())
            && ($other->key === $this->participant || SubmissionList::matches($other, $this->show)));
        $keys = $others->keys()->map(fn ($key) => (string) $key);
        $place = $keys->search($this->participant);

        return view('livewire.assignments.mark-submission', [
            'row' => $row,
            'assignment' => $this->activity->assignment,
            'latest' => $this->versions->first(),
            'returned' => $row->isReopened(),
            'returnNote' => $row->isReopened() ? Submissions::returnNote($row->current) : null,
            'others' => $others,
            'place' => $place + 1,
            'before' => $keys->get($place - 1),
            'after' => $keys->get($place + 1),
            'frozen' => $this->frozen(),
            'total' => $this->total(),
            'states' => $this->states(),
            'markers' => $this->mayAllocate() ? $this->markers() : collect(),
            'attemptsLeft' => $this->submission !== null && $row->dates->allowsAfter($this->submission->number),
            'feedbackFiles' => $row->work() ? $row->work()->files()->where('collection', 'feedback')->get() : collect(),
        ])->layout('livewire.assignments.grader-layout')
            ->title(__('Marking: :title', ['title' => $this->activity->title]));
    }

    private function findStudent(): bool
    {
        if ($this->submission) {
            $this->participant = (string) $this->rows->search(fn (Row $row) => $this->submission->group_id
                ? $row->current?->group_id === $this->submission->group_id
                : $row->student->id === $this->submission->user_id);
        }

        return $this->rows->has($this->participant);
    }

    private function row(): Row
    {
        return $this->rows->get($this->participant) ?? abort(404);
    }

    /** What the policies judge: the version on screen, or an empty one. A student's unsent draft is never named. */
    private function work(): Submission
    {
        return $this->submission ?? $this->row()->work()?->load('user')->setRelation('activity', $this->activity)
            ?? Submissions::blank($this->activity, $this->row()->student);
    }

    private function takesPoints(): bool
    {
        return $this->item->takesPoints();
    }

    /** With the workflow on, an empty rubric is fine: somebody may only want to change the state. */
    private function skipsForm(): bool
    {
        return $this->activity->assignment->workflow
            && collect($this->picks)->every(fn ($pick) => blank($pick['level'] ?? null) && blank($pick['points'] ?? null));
    }

    /** What the rubric or guide adds up to now. Null while something is still missing. */
    private function total(): ?float
    {
        try {
            return $this->form ? AdvancedGrading::work($this->form, $this->picks, (float) $this->item->max_points)[0] : null;
        } catch (ValidationException) {
            return null;
        }
    }

    private function frozen(): bool
    {
        return $this->row()->isFrozen($this->item, $this->mayRelease());
    }

    /** @return list<WorkflowState> */
    private function states(): array
    {
        return WorkflowState::choices($this->mayRelease());
    }

    private function mayRelease(): bool
    {
        return auth()->user()->can('update', $this->activity);
    }

    private function mayAllocate(): bool
    {
        return $this->activity->assignment->allocation && $this->mayRelease();
    }

    private function markers(): Collection
    {
        return Submissions::markers($this->activity);
    }

    private function fillIn(): void
    {
        $row = $this->row();

        $this->points = $row->points() === null ? '' : (string) $row->points();
        $this->feedback = $row->feedback();
        $this->state = $row->state()->value;
        $this->markerId = (string) $row->current?->marker_id;

        if ($this->form) {
            $results = AdvancedGrading::results($this->form, $row->work());
            $this->picks = $this->form->criteria->mapWithKeys(function ($criterion) use ($results) {
                $result = $results->get($criterion->id);

                return [$criterion->id => [
                    'level' => (string) $result?->grading_level_id,
                    'points' => $result instanceof GradingResult ? (string) (float) $result->points : '',
                    'comment' => (string) $result?->comment,
                ]];
            })->all();
        }
    }
}
