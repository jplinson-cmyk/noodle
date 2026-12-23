<?php

namespace App\Livewire\Forums;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\Grade;
use App\Models\Post;
use App\Models\User;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** One mark for everything a student wrote in the forum. */
class GradeForum extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    /** @var array<int|string, array{points?: string|null, feedback?: string|null}> keyed by student id */
    public array $marks = [];

    public function save(int $studentId): void
    {
        $this->allow();
        $student = $this->students()->findOrFail($studentId);
        $item = GradeBook::itemFor($this->activity);
        Gate::authorize('update', [Grade::class, $item, $student]);

        $this->validate([
            "marks.{$studentId}.points" => ['nullable', ...($item->type === 'scale' ? [Rule::in(range(1, count($item->scale->words)))] : ['numeric', 'min:0', 'max:'.(float) $item->max_points])],
            "marks.{$studentId}.feedback" => ['nullable', 'string', 'max:5000'],
        ], attributes: ["marks.{$studentId}.points" => __('mark'), "marks.{$studentId}.feedback" => __('feedback')]);

        $points = $this->marks[$studentId]['points'] ?? null;
        GradeBook::record($item, $student, blank($points) ? null : (float) $points, $this->marks[$studentId]['feedback'] ?? '', Auth::user());
        Flux::toast(variant: 'success', text: __('Mark saved for :name.', ['name' => $student->name]));
    }

    public function render(): View
    {
        $this->allow();

        $item = GradeBook::itemFor($this->activity);
        $students = $this->students()->paginate(25);
        $grades = Grade::where('grade_item_id', $item->id)->whereIn('user_id', $students->pluck('id'))->get()->keyBy('user_id');

        foreach ($students as $student) {
            $grade = $grades->get($student->id);
            $this->marks[$student->id] ??= [
                'points' => $grade?->points === null ? '' : (string) (float) $grade->points,
                'feedback' => (string) $grade?->feedback,
            ];
        }

        return view('livewire.forums.grade-forum', [
            'item' => $item,
            'students' => $students,
            'posts' => Post::query()->whereIn('user_id', $students->pluck('id'))
                ->whereHas('discussion', fn (Builder $discussion) => $discussion->where('activity_id', $this->activity->id))
                ->with('discussion:id,title')->orderBy('id')->get()->groupBy('user_id'),
        ])->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true])
            ->title(__('Grade :forum', ['forum' => $this->activity->title]));
    }

    /** @return Builder<User> */
    private function students(): Builder
    {
        return Groups::limit(GradeBook::students($this->activity->course), Auth::user(), $this->activity, $this->chosenGroup($this->activity), 'users.id');
    }

    private function allow(): void
    {
        abort_unless(in_array($this->activity->forum?->gradeType(), ['value', 'scale'], true), 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('update', [Grade::class, GradeBook::itemFor($this->activity)]);
    }
}
