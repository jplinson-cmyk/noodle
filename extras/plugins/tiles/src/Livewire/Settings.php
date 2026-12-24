<?php

namespace Addons\Tiles\Livewire;

use Addons\Tiles\Models\CourseTiles;
use Addons\Tiles\Models\Tile;
use App\Audit\Audit;
use App\Models\Course;
use App\Models\Section;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Tiles on or off for one course, and the icon and colour of each section. */
#[Title('Tiles')]
class Settings extends Component
{
    #[Locked]
    public Course $course;

    /** The section in the dialog. */
    #[Locked]
    public ?int $sectionId = null;

    public string $icon = '';

    public string $colour = '';

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
    }

    public function turn(bool $on): void
    {
        $this->authorize('update', $this->course);

        CourseTiles::updateOrCreate(['course_id' => $this->course->id], ['is_on' => $on]);
        Audit::log($on ? 'tiles.turned_on' : 'tiles.turned_off', $this->course, $this->course);

        Flux::toast(variant: 'success', text: $on ? __('Tiles are on.') : __('Tiles are off.'));
    }

    /** The course layout "Show one section per page" of the course settings. */
    public function showOneSection(): void
    {
        $this->authorize('update', $this->course);

        if ($this->course->showsOneSection()) {
            return; // somebody else was first
        }

        $old = $this->course->getRawOriginal('format_options');
        $this->course->update(['format_options' => ['layout' => 'one'] + ($this->course->format_options ?? [])]);

        Audit::log('course.updated', $this->course, $this->course, [
            'changed' => ['format_options'],
            'old' => ['format_options' => $old],
            'new' => ['format_options' => $this->course->getRawOriginal('format_options')],
        ]);

        Flux::toast(variant: 'success', text: __('Course saved.'));
    }

    public function edit(int $id): void
    {
        $this->authorize('update', $this->course);

        $tile = Tile::of($this->sections()->whereKey($id)->get())[$id] ?? abort(404);

        $this->resetValidation();
        $this->fill(['sectionId' => $id, 'icon' => $tile->icon, 'colour' => $tile->colour]);
        Flux::modal('tiles-icon')->show();
    }

    public function save(): void
    {
        $this->authorize('update', $this->course);

        $section = $this->sections()->findOrFail($this->sectionId);
        $valid = $this->validate([
            'icon' => ['required', Rule::in(array_keys(Tile::ICONS))],
            'colour' => ['required', Rule::in(array_keys(Tile::COLOURS))],
        ]);

        Tile::updateOrCreate(['section_id' => $section->id], $valid);

        Flux::modal('tiles-icon')->close();
        Flux::toast(variant: 'success', text: __('Icon saved.'));
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        $sections = $this->sections()->get();

        return view('tiles::livewire.settings', [
            'on' => CourseTiles::areOn($this->course),
            'sections' => $sections,
            'tiles' => Tile::of($sections),
        ])->layoutData(['course' => $this->course]);
    }

    /** @return HasMany<Section, Course> without General, which is never a tile */
    private function sections(): HasMany
    {
        return $this->course->sections()->where('position', '>', 0);
    }
}
