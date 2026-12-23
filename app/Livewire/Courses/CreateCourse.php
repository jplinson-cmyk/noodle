<?php

namespace App\Livewire\Courses;

use App\Audit\Audit;
use App\Content\Outline;
use App\Courses\Categories;
use App\Forums\ForumType;
use App\Models\Category;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Add a new course')]
class CreateCourse extends Component
{
    public CourseForm $form;

    public function mount(): void
    {
        $this->authorize('create', Course::class);

        $this->form->fillDefaults();

        // "Create new course" in Manage courses and categories names the category that is open.
        if ($category = Category::find(request()->integer('category'))) {
            $this->form->category_id = (string) $category->id;
        }
    }

    public function save(): void
    {
        $this->authorize('create', Course::class);

        $values = $this->form->values();
        $sections = (int) $this->validate(['form.sections' => ['required', 'integer', 'between:0,52']], attributes: ['form.sections' => __('number of sections')])['form']['sections'];

        $course = DB::transaction(function () use ($values, $sections): Course {
            $course = Course::create($values);
            Outline::begin($course, $sections);
            $course->format === 'single' || ForumType::addAnnouncements($course, $course->sections()->firstOrFail());
            Audit::log('course.created', $course, $course, ['title' => $course->title, 'code' => $course->code]);

            return $course;
        });

        $this->redirectRoute('courses.participants', $course, navigate: true);
    }

    public function render(): View
    {
        $this->authorize('create', Course::class);

        return view('livewire.courses.create-course', ['categories' => Categories::options()]);
    }
}
