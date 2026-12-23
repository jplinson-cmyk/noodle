<?php

namespace App\Livewire\Content\Concerns;

use App\Audit\Audit;
use App\Content\Outline;
use App\Models\Activity;
use App\Models\Section;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Renderless;

/**
 * Changing the outline of a course from the course page and from the course index.
 * Every id is looked up through $this->course, and every action asks the policy again.
 */
trait EditsOutline
{
    /** An activity that could not be deleted because it holds work. */
    #[Locked]
    public ?int $keptId = null;

    /** Read out by screen readers after a change. */
    #[Locked]
    public string $announcement = '';

    /** Tells the other view of the same outline to load again. */
    abstract protected function outlineChanged(): void;

    /** Remembers which sections, and insides of subsections, this person closed. The page and the index share the list. @param  array<mixed>  $ids */
    #[Renderless]
    public function rememberCollapsed(array $ids): void
    {
        $own = Section::where('course_id', $this->course->id)->orderBy('id')->pluck('id');

        Preferences::set(Auth::user(), "course.{$this->course->id}.collapsed", $own->intersect($ids)->values()->all());
    }

    /** @return list<int> */
    private function collapsed(): array
    {
        return Preferences::get(Auth::user(), "course.{$this->course->id}.collapsed", []);
    }

    public function addSection(?int $position = null): void
    {
        Gate::authorize('update', $this->course);

        $section = Outline::addSection($this->course, $position);

        $this->announcement = __(':title added.', ['title' => $section->title]);
        $this->outlineChanged();
    }

    public function renameSection(int $id, string $title): void
    {
        $this->section($id)->forceFill(['title' => mb_substr(trim($title), 0, 200)])->save();
        $this->outlineChanged();
    }

    public function toggleSection(int $id): void
    {
        $section = $this->section($id);
        abort_if($section->isGeneral(), 403);

        $section->forceFill(['is_visible' => ! $section->is_visible])->save();
        $this->outlineChanged();
    }

    /** Only one section at a time is highlighted. */
    public function highlightSection(int $id): void
    {
        $section = $this->section($id);
        $on = ! $section->is_highlighted;

        DB::transaction(function () use ($section, $on) {
            $this->course->sections()->where('is_highlighted', true)->update(['is_highlighted' => false]);
            $section->forceFill(['is_highlighted' => $on])->save();
        });
        $this->outlineChanged();
    }

    public function moveSection(int $id, int $step): void
    {
        $section = $this->section($id);
        Outline::moveSection($section, $step <=> 0);

        $this->moved('section', $section->id, $step, $section->title);
    }

    /** Dropped by hand. $position counts the movable sections from 0. */
    public function sortSection(int $id, int $position): void
    {
        Outline::placeSection($this->section($id), $position + 1);
        $this->outlineChanged();
    }

    public function duplicateSection(int $id): void
    {
        $section = $this->section($id);
        abort_if($section->isGeneral(), 403);

        $copy = Outline::duplicateSection($section);

        $this->announcement = __(':title duplicated.', ['title' => $copy->title]);
        $this->outlineChanged();
    }

    public function deleteSection(int $id): void
    {
        $section = $this->section($id);

        if ($section->isGeneral()) {
            return;
        }

        if (Activity::where('section_id', $section->id)->exists()) {
            Flux::toast(variant: 'danger', text: __('Move or delete the activities in this section first.'));

            return;
        }

        Outline::deleteSection($section);
        $this->outlineChanged();
    }

    public function restoreSection(int $id): void
    {
        Gate::authorize('update', $this->course);

        $section = Section::onlyTrashed()->where('course_id', $this->course->id)->findOrFail($id);
        $section->forceFill(['position' => Outline::nextSectionPosition($this->course->id)])->restore();
        $this->outlineChanged();
    }

    public function renameActivity(int $id, string $title): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        // An activity always has a name, so an empty one changes nothing.
        if (trim($title) !== '') {
            $activity->forceFill(['title' => mb_substr(trim($title), 0, 200)])->save();
            Audit::log('activity.updated', $activity, $this->course, ['title' => $activity->title]);
            $this->outlineChanged();
        }
    }

    public function toggleActivity(int $id): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        $this->resetValidation();

        try {
            $this->showActivity($activity, ! $activity->is_visible);
        } catch (ValidationException $e) {
            Flux::toast(variant: 'danger', text: $e->getMessage()); // the message above the list can be out of sight

            throw $e;
        }

        $this->keptId = null;
        $this->outlineChanged();
    }

    public function moveActivity(int $id, int $step): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        Outline::moveActivity($activity, $step <=> 0);

        $this->moved('activity', $activity->id, $step, $activity->title);
    }

    /** Dropped by hand into a section or subsection. $position counts from 0. */
    public function sortActivity(int $id, int $position, int $sectionId): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        if (! Outline::placeActivity($activity, $this->container($sectionId), $position)) {
            Flux::toast(variant: 'warning', text: __('A subsection cannot go inside another subsection.'));
        }

        $this->outlineChanged();
    }

    /** $step is 1 to the right or -1 to the left. */
    public function indentActivity(int $id, int $step): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        $activity->forceFill(['indent' => max(0, min(5, $activity->indent + ($step <=> 0)))])->save();
        $this->outlineChanged();
    }

    public function groupActivity(int $id, string $mode): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);
        abort_unless(in_array($mode, ['none', 'separate', 'visible'], true) && ! $this->course->group_mode_forced, 422);

        $activity->forceFill(['group_mode' => $mode])->save();
        Audit::log('activity.updated', $activity, $this->course, ['group_mode' => $mode]);
        $this->outlineChanged();
    }

    public function duplicateActivity(int $id): void
    {
        $activity = $this->activity($id);
        Gate::authorize('update', $activity);

        $copy = Outline::duplicate($activity);
        Audit::log('activity.created', $copy, $this->course, ['title' => $copy->title, 'copied_from' => $activity->id]);

        $this->announcement = __(':title duplicated.', ['title' => $copy->title]);
        $this->outlineChanged();
    }

    public function deleteActivity(int $id): void
    {
        $activity = $this->activity($id);
        Gate::authorize('delete', $activity);

        if (! $this->removeActivity($activity)) {
            $this->keptId = $activity->id;
            Flux::toast(variant: 'warning', text: __(':title was not deleted, because there is still something in it. You can hide it instead.', ['title' => $activity->title]));
        }

        $this->outlineChanged();
    }

    public function restoreActivity(int $id): void
    {
        $activity = Activity::onlyTrashed()->where('course_id', $this->course->id)->findOrFail($id);
        Gate::authorize('restore', $activity);

        Outline::restoreActivity($activity);
        Audit::log('activity.restored', $activity, $this->course, ['title' => $activity->title]);
        $this->outlineChanged();
    }

    private function showActivity(Activity $activity, bool $visible): void
    {
        $activity->forceFill(['is_visible' => $visible])->save();
        Audit::log('activity.updated', $activity, $this->course, ['is_visible' => $visible]);
    }

    /** False when it holds work, posts or marks, or is a subsection with something in it. */
    private function removeActivity(Activity $activity): bool
    {
        if (Outline::hasWork($activity) || $activity->subsection?->activities()->exists()) {
            return false;
        }

        $activity->delete();
        Audit::log('activity.deleted', $activity, $this->course, ['title' => $activity->title]);

        return true;
    }

    private function section(int $id): Section
    {
        Gate::authorize('update', $this->course);

        return $this->course->sections()->findOrFail($id);
    }

    /** A section, or the inside of a subsection: anything activities can be put in. */
    private function container(int $id): Section
    {
        Gate::authorize('update', $this->course);

        return Section::where('course_id', $this->course->id)->findOrFail($id);
    }

    private function activity(int $id): Activity
    {
        return Activity::where('course_id', $this->course->id)->findOrFail($id);
    }

    /** Moving the row in the page drops keyboard focus, so put it back on the same handle. */
    private function moved(string $kind, int $id, int $step, string $title): void
    {
        $this->announcement = $step < 0 ? __(':title moved up.', ['title' => $title]) : __(':title moved down.', ['title' => $title]);

        $this->js("document.getElementById('{$kind}-{$id}-handle')?.focus()");
        $this->outlineChanged();
    }
}
