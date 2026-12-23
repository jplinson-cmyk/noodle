<?php

namespace App\Availability;

use App\Models\Activity;
use App\Models\Section;
use Illuminate\Support\Facades\DB;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;

/**
 * "Restrict access" for a Livewire form with a public $course. The form calls fillAvailability() when it opens,
 * includes Availability::editorView in its view and stores validAvailability() when it saves.
 */
trait EditsAvailability
{
    /** @var array<string, mixed> */
    public array $availability = ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => []];

    /** An activity cannot depend on itself. */
    #[Locked]
    public ?int $restrictedActivityId = null;

    protected function fillAvailability(Activity|Section|null $item): void
    {
        $this->restrictedActivityId = $item instanceof Activity ? $item->id : null;
        $this->availability = Conditions::forInput($item?->availability ?? ['must' => true, 'match' => 'all', 'show' => true, 'conditions' => []]);
    }

    /** @return ?array<string, mixed> what to store */
    protected function validAvailability(): ?array
    {
        return Conditions::clean($this->course, $this->availability, $this->restrictedActivityId);
    }

    /** $path is '' for the main set or the place of a set inside it, such as conditions.2 */
    public function addRestriction(string $type, string $path = ''): void
    {
        abort_unless(in_array($type, array_column($this->restrictionChoices['types'], 'type'), true) && preg_match('/^(conditions\.\d+(\.(?!$)|$))*$/', $path), 404);

        $key = $path === '' ? 'conditions' : "$path.conditions";
        $conditions = data_get($this->availability, $key);
        abort_unless(is_array($conditions), 404);

        data_set($this->availability, $key, [...$conditions, Conditions::blank($type)]);
    }

    public function removeRestriction(string $path): void
    {
        abort_unless(preg_match('/^((?:conditions\.\d+\.)*conditions)\.(\d+)$/', $path, $at) && is_array($conditions = data_get($this->availability, $at[1])), 404);

        unset($conditions[(int) $at[2]]);
        data_set($this->availability, $at[1], array_values($conditions));
        $this->resetValidation();
    }

    /** @return array<string, mixed> what the lists in the editor offer */
    #[Computed]
    public function restrictionChoices(): array
    {
        $groups = DB::table('groups')->where('course_id', $this->course->id)->orderBy('name')->pluck('name', 'id')->all();
        $groupings = DB::table('groupings')->where('course_id', $this->course->id)->orderBy('name')->pluck('name', 'id')->all();

        return [
            'types' => array_values(array_filter([
                ['type' => 'completion', 'label' => __('Activity completion'), 'help' => __('Another activity must, or must not, be done first.')],
                ['type' => 'date', 'label' => __('Date'), 'help' => __('Only from, or only until, a date and time.')],
                ['type' => 'grade', 'label' => __('Grade'), 'help' => __('Students need a certain grade.')],
                $groups !== [] ? ['type' => 'group', 'label' => __('Group'), 'help' => __('Only students in one group, or in any group.')] : null,
                $groupings !== [] ? ['type' => 'grouping', 'label' => __('Grouping'), 'help' => __('Only students in a group of this grouping.')] : null,
                ['type' => 'profile', 'label' => __('User profile'), 'help' => __('Based on a field in the student\'s profile.')],
                ['type' => 'set', 'label' => __('Restriction set'), 'help' => __('Several restrictions that count as one.')],
            ])),
            'activities' => Activity::where('course_id', $this->course->id)->whereKeyNot($this->restrictedActivityId ?? 0)
                ->orderBy('section_id')->orderBy('position')->with('section.parentActivity.section')->get(['id', 'title', 'section_id'])
                ->each(fn (Activity $activity) => $activity->section?->setRelation('course', $this->course)) // its default name asks the course
                ->sortBy(fn (Activity $activity) => $activity->section?->place())
                ->groupBy(fn (Activity $activity) => $activity->section->title ?? '')
                ->map(fn ($activities) => $activities->pluck('title', 'id')->all())->all(),
            'items' => DB::table('grade_items')->leftJoin('activities', 'activities.id', '=', 'grade_items.activity_id')
                ->where('grade_items.course_id', $this->course->id)->whereNull('grade_items.deleted_at')->whereNull('activities.deleted_at')
                ->where(fn ($query) => $query->whereNull('grade_items.activity_id')->orWhere('grade_items.activity_id', '!=', $this->restrictedActivityId ?? 0))
                ->orderBy('grade_items.position')->selectRaw('grade_items.id, coalesce(activities.title, grade_items.title) as name')
                ->pluck('name', 'id')->all(),
            'groups' => $groups,
            'groupings' => $groupings,
        ];
    }
}
