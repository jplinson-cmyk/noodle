<?php

namespace App\Livewire\Assignments;

use App\Assignments\AdvancedGrading;
use App\Assignments\AssignmentType;
use App\Assignments\Dates;
use App\Assignments\Roster;
use App\Assignments\Row;
use App\Assignments\Submissions;
use App\Enums\SubmissionStatus;
use App\Files\AllowedFile;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Assignment;
use App\Models\File;
use App\Models\Grade;
use App\Models\Submission;
use App\Models\User;
use Closure;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/** The assignment part of the activity page: the student's own work, or a summary for staff. */
class AssignmentHome extends Component
{
    use WithFileUploads;

    #[Locked]
    public Activity $activity;

    /** Whether the form is open. */
    #[Locked]
    public bool $editing = false;

    /** Set while a student writes a newer version of work that is already sent. */
    #[Locked]
    public bool $sendingAgain = false;

    public string $body = '';

    /** @var array<TemporaryUploadedFile> */
    public array $uploads = [];

    /** @var array<int|string> ids of files of the last version that go along with a newer one */
    public array $keep = [];

    /** The submission statement is accepted. */
    public bool $statement = false;

    public function mount(): void
    {
        abort_unless($this->activity->type === 'assignment', 404);
        $this->authorize('view', $this->activity);

        $this->loadBody();
    }

    /** The activity page around it is not asked again when only this part changes. */
    public function hydrate(): void
    {
        $this->authorize('view', $this->activity);
    }

    /** Typing or adding a file is editing, so "Submit" saves it first. Otherwise it sends what is saved, which in a group can be newer than this page. */
    public function updated(string $property): void
    {
        if ($property === 'body' || str_starts_with($property, 'uploads')) {
            $this->editing = true;
        }
    }

    public function startEditing(): void
    {
        $this->authorizeWriting();

        $this->editing = true;
        $this->loadBody();
    }

    public function cancelEditing(): void
    {
        $this->reset('editing', 'sendingAgain', 'uploads', 'statement');
        $this->loadBody();
        $this->resetValidation();
    }

    /** Where nothing has to be submitted by hand, saving sends the work. */
    public function saveDraft(): void
    {
        $this->authorizeWriting();
        $sends = ! $this->assignment()->require_submit;
        $this->checkWork(sending: $sends);

        if ($sends) {
            Submissions::saveSent($this->activity, auth()->user(), $this->body, $this->uploads);
            $this->sent();

            return;
        }

        Submissions::saveDraft($this->activity, auth()->user(), $this->body, $this->uploads);

        $this->startOver();
        Flux::toast(variant: 'success', text: __('Draft saved. It has not been submitted yet.'));
    }

    public function submit(): void
    {
        $this->authorizeWriting();

        if (! $this->editing) {
            $this->loadBody();
        }

        $this->checkWork(sending: true);

        Submissions::submit(
            $this->editing ? Submissions::saveDraft($this->activity, auth()->user(), $this->body, $this->uploads) : $this->current,
            auth()->user(),
        );

        $this->sent();
    }

    public function removeWork(): void
    {
        $this->authorizeWriting();
        abort_if($this->current === null, 404);

        Submissions::removeWork($this->current);

        $this->startOver();
        Flux::modal('remove-work')->close();
        Flux::toast(variant: 'success', text: __('Your work was removed.'));
        $this->refreshPage();
    }

    public function startAgain(): void
    {
        $this->authorizeSendingAgain();

        $this->editing = $this->sendingAgain = true;
        $this->body = (string) $this->current->body;
        $this->keep = $this->workFiles()->pluck('id')->all();
    }

    public function cancelSendingAgain(): void
    {
        $this->cancelEditing();
    }

    public function sendAgain(): void
    {
        $this->authorizeSendingAgain();
        abort_unless($this->sendingAgain, 403);
        $this->checkWork(sending: true);

        Submissions::sendAgain($this->current, $this->body, $this->uploads, auth()->user(), $this->keptFiles());

        $this->sent();
    }

    public function discardUpload(int $index): void
    {
        unset($this->uploads[$index]);
        $this->uploads = array_values($this->uploads);
        $this->resetValidation();
    }

    public function removeFile(int $fileId): void
    {
        $draft = $this->draftOrBlank();
        $this->authorize('update', $draft);

        Submissions::removeFile($draft, $fileId);
        unset($this->current);
    }

    #[Computed]
    public function current(): ?Submission
    {
        return Submissions::current($this->activity, auth()->user())?->load('files')->setRelation('activity', $this->activity);
    }

    /** Sent versions, newest first. */
    #[Computed]
    public function versions(): Collection
    {
        return Submissions::versions($this->activity, auth()->user())
            ->with('files')
            ->where('status', '!=', SubmissionStatus::Draft)
            ->get()
            ->each->setRelation('activity', $this->activity);
    }

    /** The student's mark or feedback, only once they may see it. */
    #[Computed]
    public function grade(): ?Grade
    {
        $item = GradeBook::itemFor($this->activity);
        $grade = $item->is_visible ? $item->grades()->with('marker')->where('user_id', auth()->id())->first()?->setRelation('gradeItem', $item) : null;

        return $grade === null || $grade->is_hidden || ($grade->points === null && blank($grade->feedback)) ? null : $grade;
    }

    /** @return Collection<int, File> */
    public function workFiles(): Collection
    {
        return $this->current?->files->where('collection', 'work')->values() ?? collect();
    }

    /** The saved files that belong to what is being written. A newer version takes only the ticked ones along. */
    private function keptFiles(): Collection
    {
        return match (true) {
            ! $this->sendingAgain => $this->workFiles(),
            ! $this->assignment()->accepts_files => collect(),
            default => $this->workFiles()->whereIn('id', $this->keep)->values(),
        };
    }

    public function render(): View
    {
        $user = auth()->user();

        return view('livewire.assignments.assignment-home', [
            'assignment' => $this->assignment(),
            'item' => GradeBook::itemFor($this->activity),
            'extraFiles' => $this->activity->files()->where('collection', 'content')->orderBy('id')->get(),
            ...($user->canMark($this->activity->course) ? $this->staffData($user) : ['summary' => null]),
            ...($user->learnsIn($this->activity->course) ? $this->studentData($user) : ['learns' => false]),
        ]);
    }

    /** @return array<string, mixed> */
    private function staffData(User $user): array
    {
        $rows = Roster::for($this->activity, $user);
        // Group work counts once for the whole group.
        $count = fn (Collection $some) => $some->unique(fn (Row $row) => $row->current?->group_id ? 'group'.$row->current->group_id : $row->key)->count();
        $toMark = $rows->filter(fn (Row $row) => $row->status() === 'to_mark');

        return ['summary' => [
            'participants' => $rows->count(),
            'submitted' => $count($rows->filter(fn (Row $row) => $row->sent !== null)),
            'toMark' => $count($toMark),
            'first' => $toMark->reject(fn (Row $row) => $row->student->is($user))->keys()->first() ?? $rows->reject(fn (Row $row) => $row->student->is($user))->keys()->first(),
        ]];
    }

    /** @return array<string, mixed> */
    private function studentData(User $user): array
    {
        $assignment = $this->assignment();
        $current = $this->current;
        $dates = Dates::for($this->activity, $user);
        $sent = $this->versions->first();
        $form = AdvancedGrading::activeForm($this->activity);
        $returned = Submissions::wasReturned($current);
        $marks = $this->grade ? Submissions::marks($this->grade, $this->versions) : collect();

        // Whether this version's mark is known to the student. Everything below that a hidden mark changes must look
        // the same as before the mark, or it would give the mark away.
        $marked = ! $returned && $sent !== null && $marks->has($sent->id) && $sent->markIsFree() && $sent->status === SubmissionStatus::Marked;
        $waiting = $current !== null && $current->status !== SubmissionStatus::Draft && ! $marked && ! $current->locked
            && $user->can('submit', Submissions::blank($this->activity, $user));

        return [
            'learns' => true,
            'dates' => $dates,
            'sent' => $sent,
            'marked' => $marked,
            'team' => $assignment->team_submission ? Submissions::team($this->activity, $user) : null,
            'teamProblem' => Submissions::teamProblem($this->activity, $user),
            'waitingFor' => $this->waitingFor(),
            'takesWork' => $assignment->accepts_text || $assignment->accepts_files,
            'canWrite' => $assignment->require_submit || $current === null || $current->status === SubmissionStatus::Draft
                ? $user->can('update', $this->draftOrBlank()) : $waiting,
            'canSendAgain' => $assignment->require_submit && $waiting && $dates->allowsAfter($current->number),
            'returned' => $returned,
            'returnNote' => $returned ? (string) Submissions::returnNote($current) : '',
            'form' => $form,
            'marks' => $marks,
            // A student who sent nothing can be marked too. A returned version has no mark of its own yet.
            'feedback' => match (true) {
                $returned => null,
                $sent === null => $this->grade,
                default => $marks->get($sent->id),
            },
            // Marks held back by the workflow or by hidden names bring their rubric and files along only on release.
            'resultsOf' => fn (?Submission $work) => $form && $work?->markIsFree() ? AdvancedGrading::results($form, $work) : collect(),
        ];
    }

    /** Members who still have to submit. Null when nobody has started, so nothing is waiting. */
    private function waitingFor(): ?Collection
    {
        return $this->current?->status === SubmissionStatus::Draft && $this->current->confirmed_by
            ? Submissions::people($this->current)->whereNotIn('id', $this->current->confirmed_by)->pluck('name')
            : null;
    }

    private function assignment(): Assignment
    {
        return $this->activity->assignment;
    }

    /** What the policy judges: the student's latest version, or an empty one if nothing is saved. */
    private function draftOrBlank(): Submission
    {
        return $this->current ?? Submissions::blank($this->activity, auth()->user());
    }

    private function authorizeWriting(): void
    {
        $this->resetErrorBag();
        // Sent work that can still be edited may have a hidden mark. The answer must not say so.
        if (! $this->assignment()->require_submit && $this->current?->status === SubmissionStatus::Marked) {
            $this->authorize('submit', Submissions::blank($this->activity, auth()->user()));

            throw ValidationException::withMessages(['submission' => __('You can no longer change this work.')]);
        }

        $this->authorize('submit', $this->draftOrBlank());

        if ($problem = Submissions::teamProblem($this->activity, auth()->user())) {
            throw ValidationException::withMessages(['submission' => $problem]);
        }
    }

    private function authorizeSendingAgain(): void
    {
        $this->resetErrorBag();
        $this->authorize('submit', Submissions::blank($this->activity, auth()->user()));

        // Does not say why, because the reason can be a mark that is still hidden.
        if ($this->current?->status !== SubmissionStatus::Submitted || $this->current->locked || ! $this->assignment()->require_submit) {
            throw ValidationException::withMessages(['submission' => __('You can no longer send a newer version of this work.')]);
        }
    }

    private function checkWork(bool $sending = false): void
    {
        $assignment = $this->assignment();
        $kept = $this->keptFiles()->count();

        $this->body = $assignment->accepts_text ? $this->body : '';

        $this->validate([
            'body' => ['nullable', 'string', 'max:200000', function (string $attribute, string $value, Closure $fail) use ($assignment) {
                $words = preg_match_all('/\S+/u', $value);

                if ($assignment->word_limit !== null && $words > $assignment->word_limit) {
                    $fail(__('Your text has :count words. The limit is :limit.', ['count' => $words, 'limit' => $assignment->word_limit]));
                }
            }],
            'uploads' => ['array', 'max:'.($assignment->accepts_files ? max(0, $assignment->max_files - $kept) : 0)],
            'uploads.*' => ['bail', new AllowedFile($this->activity->course), function (string $attribute, UploadedFile $file, Closure $fail) use ($assignment) {
                $types = AssignmentType::extensions($assignment->file_types);
                $name = $file->getClientOriginalName();

                if ($types && ! in_array(Str::lower($file->getClientOriginalExtension()), $types, true)) {
                    $fail(__(':name cannot be used here. This assignment takes: :types.', ['name' => $name, 'types' => implode(', ', $types)]));
                }

                if ($assignment->max_file_mb !== null && $file->getSize() > $assignment->max_file_mb * 1024 * 1024) {
                    $fail(__(':name is too large. The limit is :limit MB.', ['name' => $name, 'limit' => $assignment->max_file_mb]));
                }
            }],
        ], [
            'uploads.max' => $assignment->accepts_files
                ? __('You can hand in up to :count files.', ['count' => $assignment->max_files])
                : __('This assignment does not take files.'),
        ]);

        if (! $sending) {
            return;
        }

        if (trim($this->body) === '' && $kept + count($this->uploads) === 0) {
            throw ValidationException::withMessages([
                $assignment->accepts_text ? 'body' : 'uploads' => match (true) {
                    ! $assignment->accepts_files => __('Write something before you submit.'),
                    ! $assignment->accepts_text => __('Add a file before you submit.'),
                    default => __('Write something or add a file before you submit.'),
                },
            ]);
        }

        if ($assignment->require_statement && ! $this->statement) {
            throw ValidationException::withMessages(['statement' => __('Tick this before you submit.')]);
        }
    }

    private function loadBody(): void
    {
        $editable = $this->current?->status === SubmissionStatus::Draft || ! $this->assignment()->require_submit;

        $this->body = $editable ? (string) $this->current?->body : '';
    }

    private function sent(): void
    {
        $this->startOver();
        Flux::modal('submit-work')->close();
        Flux::toast(variant: 'success', text: $this->current->status === SubmissionStatus::Draft
            ? __('Saved. The work goes in when every member of your group has submitted.')
            : __('Your work was submitted.'));
        $this->refreshPage();
    }

    private function startOver(): void
    {
        $this->reset('uploads', 'statement', 'editing', 'sendingAgain');
        unset($this->current, $this->versions);
        $this->loadBody();
    }

    /** The page around this shows whether the activity is done. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
    }
}
