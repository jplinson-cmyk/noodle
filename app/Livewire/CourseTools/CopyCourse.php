<?php

namespace App\Livewire\CourseTools;

use App\Audit\Audit;
use App\Courses\Categories;
use App\Courses\CopyCourse as Job;
use App\Models\Course;
use App\Models\CourseCopy;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Copy course')]
class CopyCourse extends Component
{
    #[Locked]
    public Course $course;

    public string $title = '';

    public string $code = '';

    public string $category_id = '';

    public bool $is_published = false;

    public ?string $starts_at = null;

    public ?string $ends_at = null;

    /** The copy to open as soon as it is ready. */
    #[Locked]
    public ?int $viewing = null;

    public function mount(Course $course): void
    {
        $this->authorize('copy', $course);

        $this->course = $course;
        $this->fill([
            'title' => Str::limit($course->title, 180, '').' '.__('(copy)'),
            'code' => Str::limit($course->code, 45, '').'-copy',
            'category_id' => (string) $course->category_id,
            'starts_at' => LocalTime::forInput($course->starts_at),
            'ends_at' => LocalTime::forInput($course->ends_at),
        ]);
    }

    public function copy(bool $view = false): void
    {
        $this->authorize('copy', $this->course);

        $values = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'code' => ['required', 'string', 'max:50', Rule::unique('courses', 'code')],
            'category_id' => ['required', 'integer', Rule::exists('categories', 'id')],
            'is_published' => ['boolean'],
            'starts_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'ends_at' => ['nullable', 'date_format:Y-m-d\TH:i', Rule::when(filled($this->starts_at), ['after:starts_at'])],
        ], [
            'code.unique' => __('Another course uses this short name. Deleted courses keep theirs.'),
            'ends_at.after' => __('The course must end after it starts.'),
        ], [
            'title' => __('course full name'), 'code' => __('course short name'), 'category_id' => __('category'),
            'starts_at' => __('start date'), 'ends_at' => __('end date'),
        ]);

        $copy = CourseCopy::create(['source_id' => $this->course->id, 'user_id' => Auth::id(), 'settings' => [
            ...$values,
            'category_id' => (int) $values['category_id'],
            'starts_at' => LocalTime::toUtc($values['starts_at'] ?: null)?->toIso8601ZuluString(),
            'ends_at' => LocalTime::toUtc($values['ends_at'] ?: null)?->toIso8601ZuluString(),
        ]]);
        Audit::log('course.copy_started', $this->course, $this->course, ['code' => $values['code']]);
        Job::dispatch($copy);

        Flux::toast(variant: 'success', text: __('The copy is being made. You get a notification when it is ready.'));

        if (! $view) {
            $this->redirectRoute('courses.show', $this->course, navigate: true);

            return;
        }

        $this->viewing = $copy->id;
        $this->arrive();
    }

    /** "Copy and view": the copy is made in the background, so the page asks for it until it is there. */
    public function arrive(): void
    {
        $copy = $this->viewing ? CourseCopy::where('source_id', $this->course->id)->find($this->viewing) : null;

        if ($copy?->target_id) {
            $this->redirectRoute('courses.show', $copy->target_id, navigate: true);
        } elseif ($copy?->status === 'failed') {
            $this->viewing = null;
        }
    }

    public function render(): View
    {
        $this->authorize('copy', $this->course);

        return view('livewire.course-tools.copy-course', [
            'categories' => Categories::options(),
            'copies' => CourseCopy::where('source_id', $this->course->id)->with(['user', 'target'])->latest('id')->limit(20)->get(),
        ])->layoutData(['course' => $this->course]);
    }
}
