<?php

namespace App\Livewire\Content;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Audit\Audit;
use App\Availability\EditsAvailability;
use App\Completion\Completion;
use App\Content\Contents;
use App\Content\Outline;
use App\Content\SubsectionType;
use App\Forums\Tracking;
use App\Livewire\Content\Concerns\EditsOutline;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Section;
use App\Support\EditMode;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection as Models;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Attributes\Renderless;
use Livewire\Component;

class CoursePage extends Component
{
    use EditsAvailability, EditsOutline;

    #[Locked]
    public Course $course;

    /** ?section=12 in the address shows that section alone. */
    #[Locked]
    public ?int $only = null;

    /** The section open in the settings form. */
    #[Locked]
    public ?int $sectionId = null;

    public string $sectionTitle = '';

    public ?string $sectionSummary = '';

    /**
     * What the "Move" dialog is moving.
     *
     * @var array{kind: string, ids: list<int>}|null
     */
    #[Locked]
    public ?array $moving = null;

    public bool $bulk = false;

    /** @var list<string> ticked rows, such as "activity-12" or "section-3" */
    public array $picked = [];

    public function mount(Course $course): void
    {
        // Someone from outside gets the ways in, where there are any.
        if (Gate::denies('view', $course) && ! Auth::user()->learnsIn($course) && Gate::allows('seeInCatalogue', $course)) {
            $this->redirectRoute('courses.join', $course, navigate: true);

            return;
        }

        Gate::authorize('view', $course);

        $this->only = request()->integer('section') ?: null;

        $activity = $course->format === 'single' && ! $this->editing()
            ? $course->activities()->find($course->format_options['activity_id'] ?? null)
            : null;

        if ($activity && Gate::allows('view', $activity)) {
            $this->redirectRoute('activities.show', $activity, navigate: true);
        }
    }

    public function hydrate(): void
    {
        // Livewire reloads a deleted course as if it were still there.
        abort_if($this->course->trashed(), 404);

        Gate::authorize('view', $this->course);
    }

    #[On('outline-changed')]
    public function reload(): void {}

    #[On('edit-section')]
    public function editSection(int $id): void
    {
        $section = $this->section($id);

        $this->resetValidation();
        $this->sectionId = $section->id;
        $this->sectionTitle = $section->hasOwnTitle() ? $section->title : '';
        $this->sectionSummary = $section->summary;
        $this->fillAvailability($section);

        Flux::modal('section-form')->show();
    }

    public function saveSection(): void
    {
        Gate::authorize('update', $this->course);
        abort_if($this->sectionId === null, 404);

        $section = $this->section($this->sectionId);

        $valid = $this->validate([
            'sectionTitle' => ['nullable', 'string', 'max:200'],
            'sectionSummary' => ['nullable', 'string', 'max:10000'],
        ], attributes: ['sectionTitle' => __('section name'), 'sectionSummary' => __('description')]);

        $section->forceFill([
            'title' => trim((string) $valid['sectionTitle']),
            'summary' => $valid['sectionSummary'] ?: null,
            // General is the page's own introduction, so it is always open.
            'availability' => $section->isGeneral() ? null : $this->validAvailability(),
        ])->save();

        $this->outlineChanged();
        Flux::modal('section-form')->close();
    }

    /** Subsections start with a default name, like sections, and are renamed on the page. */
    public function addSubsection(int $sectionId): void
    {
        $section = $this->section($sectionId);
        $type = ActivityTypes::offered()[SubsectionType::KEY] ?? abort(404);

        DB::transaction(function () use ($section, $type) {
            $activity = (new Activity)->forceFill([
                'course_id' => $this->course->id,
                'section_id' => $section->id,
                'type' => $type->key(),
                'title' => __('New subsection'),
                'position' => Outline::nextActivityPosition($section->id),
            ]);
            $activity->save();
            $type->save($activity, []);
            Audit::log('activity.created', $activity, $this->course, ['title' => $activity->title]);
        });

        $this->outlineChanged();
    }

    /** The student's own tick, for activities that ask for one. */
    public function tick(int $id): void
    {
        $activity = $this->activity($id);
        Gate::authorize('complete', $activity);

        $activity->completions()->whereBelongsTo(Auth::user())->exists()
            ? Completion::forget($activity, Auth::user())
            : Completion::record($activity, Auth::user(), 'manual');

        $this->outlineChanged();
    }

    #[On('open-move')]
    public function openMove(string $kind, ?int $id = null): void
    {
        Gate::authorize('update', $this->course);
        abort_unless(in_array($kind, ['section', 'activity'], true), 422);

        $ids = $id === null ? $this->pickedIds($kind) : [$id];

        if ($ids !== []) {
            $this->moving = ['kind' => $kind, 'ids' => $ids];
            Flux::modal('move')->show();
        }
    }

    /** Puts what is being moved at the start of a section, or right after one of its activities. */
    public function moveActivitiesTo(int $sectionId, ?int $afterId = null): void
    {
        $into = $this->container($sectionId);
        abort_unless(($this->moving['kind'] ?? null) === 'activity', 422);

        DB::transaction(function () use ($into, $afterId) {
            foreach ($this->moving['ids'] as $id) {
                $activity = $this->activity($id);
                Gate::authorize('update', $activity);

                // Counted again for each one, because every move shifts the rest.
                $others = $into->activities()->whereKeyNot($id)->pluck('id');
                $after = $afterId === null ? false : $others->search($afterId);

                // The dialog does not offer a place inside a subsection to another subsection.
                abort_unless(Outline::placeActivity($activity, $into, $after === false ? ($afterId === null ? 0 : $others->count()) : $after + 1), 422);
                $afterId = $id;
            }
        });

        $this->finishMove();
    }

    public function moveSectionsAfter(int $sectionId): void
    {
        $this->section($sectionId);
        abort_unless(($this->moving['kind'] ?? null) === 'section', 422);

        DB::transaction(function () use ($sectionId) {
            foreach ($this->moving['ids'] as $id) {
                $section = $this->section($id);
                $order = $this->course->sections()->where('position', '>', 0)->whereKeyNot($id)->pluck('id');
                $after = $order->search($sectionId);

                Outline::placeSection($section, $after === false ? 1 : $after + 2);
                $sectionId = $id;
            }
        });

        $this->finishMove();
    }

    public function toggleBulk(): void
    {
        Gate::authorize('update', $this->course);

        $this->bulk = ! $this->bulk;
        $this->picked = [];
    }

    public function bulkShow(bool $visible): void
    {
        $this->eachPicked(
            fn (Activity $activity) => $this->showActivity($activity, $visible),
            fn (Section $section) => $section->forceFill(['is_visible' => $visible])->save(),
        );
    }

    public function bulkDuplicate(): void
    {
        $left = 0;

        $this->eachPicked(
            function (Activity $activity) use (&$left) {
                ActivityTypes::for($activity) instanceof MissingType ? $left++ : Outline::duplicate($activity);
            },
            fn (Section $section) => Outline::duplicateSection($section),
        );
        $this->picked = [];

        if ($left > 0) {
            Flux::toast(variant: 'warning', text: trans_choice(':count item was not copied, because it is not available at the moment.|:count items were not copied, because they are not available at the moment.', $left));
        }
    }

    public function bulkDelete(): void
    {
        $kept = 0;

        $this->eachPicked(
            function (Activity $activity) use (&$kept) {
                $kept += $this->removeActivity($activity) ? 0 : 1;
            },
            function (Section $section) use (&$kept) {
                if ($section->activities()->exists()) {
                    $kept++;
                } else {
                    Outline::deleteSection($section);
                }
            },
        );
        $this->picked = [];

        if ($kept > 0) {
            Flux::toast(variant: 'warning', text: trans_choice(':count item was kept because it still holds work or activities.|:count items were kept because they still hold work or activities.', $kept));
        }
    }

    #[Renderless]
    public function starType(string $key): void
    {
        ActivityTypes::get($key);

        $starred = Preferences::get(Auth::user(), 'chooser.starred', []);

        Preferences::set(Auth::user(), 'chooser.starred', in_array($key, $starred, true)
            ? array_values(array_diff($starred, [$key]))
            : [...$starred, $key]);
    }

    public function render(): View
    {
        $user = Auth::user();
        $canEdit = $user->can('update', $this->course);
        $editing = $canEdit && $this->editing();
        $learner = $user->learnsIn($this->course);
        $all = Contents::for($this->course, $user);
        $sections = $this->sectionsToShow($all, $editing);
        $rows = (new Models($all->flatMap(fn (Section $section) => $section->activities->flatMap(
            fn (Activity $activity) => [$activity, ...($activity->subsection->activities ?? [])]
        ))))->load(['files', 'fileResource', 'folder', 'link', 'forum']);

        return view('livewire.content.course-page', [
            'all' => $all,
            'sections' => $sections,
            'types' => collect(ActivityTypes::all()),
            'user' => $user,
            'canEdit' => $canEdit,
            'editing' => $editing,
            'staff' => $user->canMark($this->course),
            'learner' => $learner,
            'summaries' => $this->course->showsOneSection() && $this->only === null && ! $editing,
            'completed' => $learner ? ActivityCompletion::where('user_id', $user->id)
                ->whereIn('activity_id', $this->course->activities()->select('id'))
                ->pluck('activity_id')->all() : [],
            // Asked once for the whole course: a personal extension keeps a closed activity open.
            'open' => $learner ? Activity::openTo($user)->where('course_id', $this->course->id)->pluck('id')->all() : [],
            // shortcut: a few queries for each forum, because groups decide per forum what somebody may read; count them together when a course has dozens.
            'unread' => $rows->where('type', 'forum')->mapWithKeys(fn (Activity $activity) => [$activity->id => Tracking::unread($activity, $user)->sum()])->all(),
            'progress' => $learner ? Completion::progress($this->course, $user) : null,
            'collapsed' => $this->collapsed(),
            'starred' => $editing ? Preferences::get($user, 'chooser.starred', []) : [],
            'kept' => $editing && $this->keptId ? $this->course->activities()->find($this->keptId) : null,
            'deletedSections' => $editing ? Section::onlyTrashed()->where('course_id', $this->course->id)->whereNull('parent_activity_id')->get() : collect(),
            'deletedActivities' => $editing ? Activity::onlyTrashed()->where('course_id', $this->course->id)->get() : collect(),
        ])->title($this->course->title)
            ->layoutData(['course' => $this->course, 'activity' => null, 'canEdit' => $canEdit]);
    }

    protected function outlineChanged(): void
    {
        $this->dispatch('outline-changed')->to(CourseIndex::class);
    }

    private function editing(): bool
    {
        return EditMode::on(Auth::user());
    }

    /**
     * All sections or, when the address names one, that one under General. An empty General section is only shown while editing the whole page.
     *
     * @param  Collection<int, Section>  $all
     * @return Collection<int, Section>
     */
    private function sectionsToShow(Collection $all, bool $editing): Collection
    {
        abort_if($this->only !== null && ! $all->contains('id', $this->only), 404);

        return $all->filter(fn (Section $section) => $section->isGeneral() && $section->id !== $this->only
            ? $section->activities->isNotEmpty() || $section->summary || ($editing && $this->only === null)
            : $this->only === null || $section->id === $this->only)->values();
    }

    private function finishMove(): void
    {
        $this->announcement = __('Moved.');
        $this->moving = null;
        $this->picked = [];
        $this->outlineChanged();

        Flux::modal('move')->close();
    }

    /** @return list<int> */
    private function pickedIds(string $kind): array
    {
        return collect($this->picked)->filter(fn ($row) => is_string($row) && preg_match("/^{$kind}-\d+$/", $row))
            ->map(fn (string $row) => (int) substr($row, strlen($kind) + 1))->unique()->values()->all();
    }

    /** General is left out: it cannot be hidden, copied or deleted. */
    private function eachPicked(callable $activities, callable $sections): void
    {
        Gate::authorize('update', $this->course);
        $this->resetValidation();

        DB::transaction(function () use ($activities, $sections) {
            foreach ($this->pickedIds('activity') as $id) {
                $activity = $this->activity($id);
                Gate::authorize('update', $activity);
                $activities($activity);
            }

            foreach ($this->pickedIds('section') as $id) {
                $section = $this->section($id);
                $section->isGeneral() || $sections($section);
            }
        });

        $this->outlineChanged();
    }
}
