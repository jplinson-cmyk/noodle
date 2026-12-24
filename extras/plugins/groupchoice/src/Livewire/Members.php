<?php

namespace Addons\Groupchoice\Livewire;

use Addons\Groupchoice\Choices;
use Addons\Groupchoice\Models\Option;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\User;
use App\People\Download;
use Flux\Flux;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Who is in which group and who still has to choose. Teachers put people in a group here. */
class Members extends Component
{
    #[Locked]
    public Activity $activity;

    /** @var array<int, mixed> ids of people */
    public array $selected = [];

    /** The id of an option, or "none" to take people out of their group. */
    public string $moveTo = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'groupchoice', 404);
        $this->authorizePage();
    }

    public function hydrate(): void
    {
        $this->authorizePage();
    }

    public function move(): void
    {
        Gate::authorize('update', $this->activity);
        $options = Choices::options($this->activity);
        $this->validate([
            'selected' => ['required', 'array'],
            'selected.*' => ['integer'],
            'moveTo' => ['required', Rule::in(['none', ...$options->modelKeys()])],
        ], [
            'selected.required' => __('Select at least one person first.'),
            'moveTo.*' => __('Choose where they go.'),
        ]);

        $people = GradeBook::students($this->activity->course)->with('enrolments')->findMany($this->selected);
        Choices::move($this->activity, $people, $this->moveTo === 'none' ? null : (int) $this->moveTo);

        $this->reset('selected', 'moveTo');
        Flux::toast(variant: 'success', text: trans_choice('{0} Nobody was moved.|{1} One person was moved.|[2,*] :count people were moved.', $people->count()));
    }

    public function download(string $format): StreamedResponse
    {
        Download::start('groupchoice.members.downloaded', $this->activity, $this->activity->course);

        $people = $this->people();
        $options = Choices::options($this->activity);
        $inside = $this->inside($options, $people);
        $groups = [];

        foreach ($options as $option) {
            foreach ($inside->get($option->group_id, []) as $member) {
                $groups[$member->id][] = $option->group->name;
            }
        }

        return Download::table($format, $this->activity->title.' '.__('Members'), [__('Name'), __('Email'), __('Group')],
            $people->map(fn (User $person) => [$person->name, $person->email, implode(', ', $groups[$person->id] ?? [])]));
    }

    public function render(): Page
    {
        $people = $this->people();
        $options = Choices::options($this->activity);
        $inside = $this->inside($options, $people);

        return view('groupchoice::livewire.members', [
            'options' => $options,
            'inside' => $inside,
            'waiting' => $people->except($inside->flatten()->pluck('id')->all()),
            'people' => $people->count(),
            'canMove' => Auth::user()->can('update', $this->activity),
            'limited' => Groups::visibleTo(Auth::user(), $this->activity) !== null,
        ])->title(__('Members: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function authorizePage(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    /** @return Collection<int, User> the students this person may see, by name */
    private function people(): Collection
    {
        return Groups::limit(GradeBook::students($this->activity->course), Auth::user(), $this->activity, column: 'users.id')->get();
    }

    /**
     * @param  Collection<int, Option>  $options
     * @param  Collection<int, User>  $people
     * @return \Illuminate\Support\Collection<int, Collection<int, User>> those of $people who are in a group, by group id
     */
    private function inside(Collection $options, Collection $people): \Illuminate\Support\Collection
    {
        return DB::table('group_members')->whereIn('group_id', $options->pluck('group_id'))->get(['group_id', 'user_id'])
            ->groupBy('group_id')->map(fn ($members) => $people->only($members->pluck('user_id')->all()));
    }
}
