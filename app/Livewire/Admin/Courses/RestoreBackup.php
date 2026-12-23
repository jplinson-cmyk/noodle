<?php

namespace App\Livewire\Admin\Courses;

use App\Backups\Archive;
use App\Backups\BadBackup;
use App\Backups\RestoreCourse;
use App\Courses\Categories;
use App\Models\Backup;
use App\Models\Course;
use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\Features\SupportFileUploads\TemporaryUploadedFile;
use Livewire\WithFileUploads;

/** Restore a course: choose a file, say what the new course is called, wait. Always a new course, never into an old one. */
#[Title('Restore a course')]
class RestoreBackup extends Component
{
    use WithFileUploads;

    /** @var TemporaryUploadedFile|null */
    public $file = null;

    /** The chosen file on the private disk. */
    #[Locked]
    public ?string $path = null;

    #[Locked]
    public bool $uploaded = false;

    /** @var array<string, mixed> what the file says about itself */
    #[Locked]
    public array $manifest = [];

    public string $title = '';

    public string $code = '';

    public string $category_id = '';

    public bool $people = false;

    public function boot(): void
    {
        Gate::authorize('create', Course::class);
    }

    public function mount(): void
    {
        if ($id = request()->integer('backup')) {
            $this->useBackup($id);
        }
    }

    public function check(): void
    {
        $this->validate(['file' => ['required', 'file', 'extensions:zip', 'mimetypes:application/zip,application/x-zip-compressed']],
            array_fill_keys(['file.extensions', 'file.mimetypes'], __('This is not a zip file. Choose a backup made by Noodle.')));

        $this->forget();
        $path = $this->file->storeAs('backups/uploads', Str::random(40).'.zip', ['disk' => 'local']);
        $this->reset('file');

        try {
            $this->read($path, uploaded: true);
        } catch (ValidationException $e) {
            Storage::disk('local')->delete($path);

            throw $e;
        }
    }

    public function useBackup(int $id): void
    {
        $backup = Backup::where('status', 'done')->findOrFail($id);
        Gate::authorize('view', $backup);

        $this->forget();
        $this->read((string) $backup->path, uploaded: false);
        $this->category_id = $this->category_id ?: (string) $backup->course->category_id;
    }

    public function restore(): void
    {
        abort_if($this->path === null, 404);

        $valid = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'code' => ['required', 'string', 'max:50', Rule::unique('courses', 'code')],
            'category_id' => ['required', 'integer', 'exists:categories,id'],
        ], ['code.unique' => __('Another course uses this short name. Deleted courses keep theirs.')], [
            'title' => __('full name'), 'code' => __('short name'), 'category_id' => __('category'),
        ]);

        if ($this->running()) {
            throw ValidationException::withMessages(['title' => __('Another course is still being restored. Wait for it to finish.')]);
        }

        RestoreCourse::remember(Auth::user(), ['status' => 'queued', 'title' => $valid['title'], 'at' => now()->timestamp]);
        RestoreCourse::dispatch(Auth::user(), $this->path, ['category_id' => (int) $valid['category_id']] + $valid,
            $this->people && ($this->manifest['people'] ?? false), $this->uploaded);

        $this->reset('path', 'uploaded', 'manifest', 'title', 'code', 'category_id', 'people');
    }

    public function cancel(): void
    {
        $this->forget();
        $this->reset('manifest', 'title', 'code', 'category_id', 'people');
        $this->resetValidation();
    }

    public function render(): View
    {
        return view('livewire.admin.courses.restore-backup', [
            'state' => $this->path === null ? RestoreCourse::state(Auth::user()) : null,
            'categories' => Categories::options(),
            'made' => $this->manifest ? Carbon::parse($this->manifest['created_at']) : null,
            'backups' => $this->path === null
                ? Backup::where('status', 'done')->with('course')->latest('id')->limit(20)->get()->filter(fn (Backup $backup) => Gate::allows('view', $backup))
                : collect(),
        ]);
    }

    private function running(): bool
    {
        $state = RestoreCourse::state(Auth::user());

        return ($state['status'] ?? null) === 'queued' && ($state['at'] ?? 0) > now()->subHour()->timestamp;
    }

    private function read(string $path, bool $uploaded): void
    {
        try {
            $archive = Archive::open(Storage::disk('local')->path($path));
            $archive->close();
        } catch (BadBackup $e) {
            throw ValidationException::withMessages(['file' => $e->getMessage()]);
        }

        $code = $archive->manifest['code'];

        for ($n = 2; Course::withTrashed()->where('code', $code)->exists(); $n++) {
            $code = Str::limit($archive->manifest['code'], 45, '').'-'.$n;
        }

        [$this->path, $this->uploaded, $this->manifest] = [$path, $uploaded, $archive->manifest];
        $this->title = Str::limit($archive->manifest['title'], 185, '').' '.__('(restored)');
        $this->code = $code;
        $this->category_id = (string) Settings::get('course_default_category');
        $this->people = false;
        $this->resetValidation();
    }

    /** An uploaded file nobody uses any more. */
    private function forget(): void
    {
        if ($this->uploaded && $this->path !== null) {
            Storage::disk('local')->delete($this->path);
        }

        $this->reset('path', 'uploaded');
    }
}
