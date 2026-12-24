<?php

namespace Addons\Wordgames\Livewire;

use Addons\Wordgames\Models\Play;
use App\Grades\GradeBook;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\User;
use App\People\Download;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Every student with their best score. */
class Scores extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'wordgames', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        abort_unless(Auth::user()->canMark($this->activity->course), 403);
    }

    /** For everyone in the chosen group, not only this page. */
    public function download(): StreamedResponse
    {
        Download::start('wordgames.scores.downloaded', $this->activity, $this->activity->course);
        $students = $this->students()->get(['users.id', 'name', 'email']);
        $scores = $this->scores($students);

        return Download::table('csv', "{$this->activity->title} scores", [__('Name'), __('Email'), __('Finished games'), __('Best score %'), __('Last game')],
            $students->map(function (User $student) use ($scores): array {
                $score = $scores->get($student->id);

                return [$student->name, $student->email, (int) $score?->games, $score ? (float) $score->best : null, $score ? LocalTime::display($score->last) : null];
            }));
    }

    public function render(): View
    {
        $students = $this->students()->paginate(50);

        return view('wordgames::livewire.scores', [
            'students' => $students,
            'scores' => $this->scores($students->getCollection()),
        ])->title(__('Scores'))->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Builder<User> the students this member of staff may see */
    private function students(): Builder
    {
        return $this->limitToGroup(GradeBook::students($this->activity->course), $this->activity, 'users.id');
    }

    /**
     * @param  Collection<int, User>  $students
     * @return Collection<int, Play> by student: games, best and last
     */
    private function scores(Collection $students): Collection
    {
        return Play::where('activity_id', $this->activity->id)->whereNotNull('finished_at')->whereIn('user_id', $students->pluck('id'))
            ->groupBy('user_id')->selectRaw('user_id, count(*) as games, max(score) as best, max(finished_at) as last')
            ->withCasts(['last' => 'datetime'])->get()->keyBy('user_id');
    }
}
