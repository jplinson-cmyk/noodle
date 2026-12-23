<?php

namespace App\Livewire\Courses;

use App\Audit\Audit;
use App\Content\SubsectionType;
use App\Courses\Categories;
use App\Courses\CheckCompletion;
use App\Courses\EnrolmentKey;
use App\Courses\Enrolments;
use App\Files\AllowedFile;
use App\Files\FileStore;
use App\Models\Course;
use App\Models\File;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

#[Title('Course settings')]
class EditCourse extends Component
{
    use WithFileUploads;

    #[Locked]
    public Course $course;

    public CourseForm $form;

    /** @var TemporaryUploadedFile|null */
    public $cover = null;

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
        $this->form->fillFrom($course);
    }

    public function save(bool $display = true): void
    {
        $this->authorize('update', $this->course);

        $values = $this->form->values($this->course);

        if ($this->cover) {
            $this->saveCover();
        }

        $this->change($values);

        Flux::toast(variant: 'success', text: __('Course saved.'));

        $display
            ? $this->redirectRoute('courses.show', $this->course, navigate: true)
            : $this->redirectRoute('courses.index', navigate: true);
    }

    public function saveCover(): void
    {
        $this->authorize('update', $this->course);

        $this->validate([
            'cover' => ['required', 'image', 'mimes:jpg,jpeg,png,webp', new AllowedFile],
        ], attributes: ['cover' => __('cover image')]);

        $old = $this->covers();

        FileStore::store($this->course, $this->cover, 'cover', Auth::user());
        $old->each(FileStore::delete(...));

        $this->reset('cover');

        Flux::toast(variant: 'success', text: __('Cover image saved.'));
    }

    public function removeCover(): void
    {
        $this->authorize('update', $this->course);

        $this->covers()->each(FileStore::delete(...));

        Flux::toast(text: __('Cover image removed.'));
    }

    public function publish(): void
    {
        $this->authorize('update', $this->course);

        $this->change(['is_published' => true]);

        Flux::toast(variant: 'success', text: __('Course published.'));
    }

    public function unpublish(): void
    {
        $this->authorize('update', $this->course);

        $this->change(['is_published' => false]);

        Flux::toast(text: __('Course hidden from students.'));
    }

    public function openSelfEnrolment(): void
    {
        $this->authorize('update', $this->course);

        $this->change(['self_enrolment' => true, 'enrolment_key' => EnrolmentKey::generate()]);

        Flux::toast(variant: 'success', text: __('People can now join with the new key.'));
    }

    public function closeSelfEnrolment(): void
    {
        $this->authorize('update', $this->course);

        $this->change(['self_enrolment' => false, 'enrolment_key' => null]);

        Flux::toast(text: __('Nobody can join with a key now.'));
    }

    public function delete(): void
    {
        $this->authorize('delete', $this->course);

        $this->course->delete();
        Audit::log('course.deleted', $this->course, $this->course, ['title' => $this->course->title]);

        $this->redirectRoute('courses.index', navigate: true);
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        return view('livewire.courses.edit-course', [
            'categories' => Categories::options(),
            'currentCover' => $this->covers()->last(),
            'activities' => $this->course->activities()->where('type', '!=', SubsectionType::KEY)->orderBy('title')->pluck('title', 'id'),
            'groupings' => $this->course->groupings()->pluck('name', 'id'),
        ])->layoutData(['course' => $this->course]);
    }

    /** @param  array<string, mixed>  $values */
    private function change(array $values): void
    {
        $old = $this->course->getAttributes();
        $this->course->update($values);
        $changed = array_keys(Arr::except($this->course->getChanges(), ['updated_at']));

        if ($changed === []) {
            return;
        }

        // The key is a secret: record that it changed, never its value.
        $logged = array_diff($changed, ['enrolment_key']);

        Audit::log('course.updated', $this->course, $this->course, [
            'changed' => $changed,
            'old' => Arr::only($old, $logged),
            'new' => Arr::only($this->course->getAttributes(), $logged),
        ]);

        if (in_array('is_published', $changed, true) && $this->course->is_published) {
            Enrolments::tellWaitingStudents($this->course);
        }

        if (in_array('completion_enabled', $changed, true) && $this->course->completion_enabled) {
            CheckCompletion::dispatch($this->course);
        }
    }

    /** @return Collection<int, File> */
    private function covers()
    {
        return $this->course->files()->where('collection', 'cover')->orderBy('id')->get();
    }
}
