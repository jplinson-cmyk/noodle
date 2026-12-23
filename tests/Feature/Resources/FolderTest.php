<?php

namespace Tests\Feature\Resources;

use App\Content\Outline;
use App\Livewire\Resources\FolderFiles;
use App\Models\Activity;
use App\Models\Folder;
use App\Models\User;
use App\Resources\FolderContents;
use Illuminate\Http\UploadedFile;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use ZipArchive;

class FolderTest extends ResourcesTestCase
{
    /** @param  array<string, mixed>  $settings */
    private function folder(array $settings = []): Activity
    {
        return Folder::factory()->create(['activity_id' => $this->activity('folder', ['title' => 'Week one slides'])->id] + $settings)->activity;
    }

    private function files(Activity $activity, ?User $as = null): Testable
    {
        return Livewire::actingAs($as ?? $this->person('teacher'))->test(FolderFiles::class, ['activity' => $activity]);
    }

    public function test_a_teacher_makes_a_folder_and_students_read_it(): void
    {
        $this->add('folder')->set('settings.files', [
            UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf'),
            UploadedFile::fake()->create('map.png', 10, 'image/png'),
        ])->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $this->assertEqualsCanonicalizing(['notes.pdf', 'map.png'], $activity->files()->where('collection', 'folder')->pluck('name')->all());

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertOk()
            ->assertSee('notes.pdf')->assertSee('Download folder')->assertDontSee('Edit files');
        $this->actingAs($this->person('teacher'))->get(route('activities.show', $activity))->assertSee('Edit files');
    }

    public function test_an_unsafe_file_is_refused(): void
    {
        $this->add('folder')->set('settings.files', [UploadedFile::fake()->createWithContent('x.html', '<script>1</script>')])
            ->call('save')->assertHasErrors('settings.files.0');

        $this->assertSame(0, Activity::count());
    }

    public function test_only_teachers_manage_the_files(): void
    {
        $activity = $this->folder();
        $file = $this->store($activity, 'a.pdf', collection: 'folder');

        foreach (['admin' => 200, 'teacher' => 200, 'assistant' => 403, 'student' => 403, 'other' => 404, 'teacher elsewhere' => 404] as $role => $status) {
            $this->actingAs($this->person($role))->get(route('folders.files', $activity))->assertStatus($status);
        }

        $page = Activity::factory()->for($this->section)->page()->create();
        $this->actingAs($this->person('teacher'))->get(route('folders.files', $page))->assertNotFound();

        $teacher = $this->person('teacher');
        $form = $this->files($activity, $teacher);
        $teacher->enrolments()->update(['role' => 'student']);
        $this->actingAs($teacher->fresh());
        $form->call('removeFile', $file->id)->assertForbidden();
        $this->assertNotNull($file->fresh());
    }

    public function test_files_go_into_sub_folders_and_keep_their_ending_when_renamed(): void
    {
        $activity = $this->folder();
        $page = $this->files($activity);

        foreach ([1, 2] as $time) {
            $page->set('uploads', [UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf')])->set('into', ' Week 1 / Slides/')
                ->call('addFiles')->assertHasNoErrors()->assertSet('uploads', []);
        }

        $this->assertSame([['notes.pdf', 'Week 1/Slides'], ['notes (2).pdf', 'Week 1/Slides']], $activity->files()->get()->map(fn ($file) => [$file->name, $file->folder])->all());

        $second = $activity->files()->firstWhere('name', 'notes (2).pdf');
        $page->call('editFile', $second->id)->assertSet('name', 'notes (2)')->assertSet('folder', 'Week 1/Slides')
            ->set('name', 'a/b')->call('saveFile')->assertHasErrors('name')
            ->set('name', 'tides.exe')->set('folder', '')->call('saveFile')->assertHasNoErrors();
        $this->assertSame(['tides.exe.pdf', null], [$second->fresh()->name, $second->fresh()->folder]);

        $page->call('removeFile', $second->id);
        $this->assertNull($second->fresh());

        $page->set('uploads', [UploadedFile::fake()->create('deep.pdf', 1, 'application/pdf')])->set('into', 'a/b/c/d/e/f')->call('addFiles')->assertHasErrors('into');
        $page->set('uploads', [])->set('into', '')->call('addFiles')->assertHasErrors('uploads');
    }

    public function test_paths_cannot_climb_out_of_the_folder(): void
    {
        foreach (['../../etc' => 'etc', '..\\..\\x' => 'x', '/a//b/' => 'a/b', ' . / .. ' => null, '' => null, "a\0b:c" => 'abc'] as $typed => $path) {
            $this->assertSame($path, FolderContents::path($typed), $typed);
        }
    }

    public function test_a_file_of_another_folder_cannot_be_changed(): void
    {
        $file = $this->store($this->folder(), 'a.pdf', collection: 'folder');
        $mine = $this->folder();

        foreach (['editFile', 'removeFile'] as $action) {
            $this->files($mine)->call($action, $file->id)->assertNotFound();
            $this->assertNotNull($file->fresh());
        }
    }

    public function test_everything_downloads_as_one_archive(): void
    {
        $activity = $this->folder();
        $url = route('folders.download', $activity);
        $student = $this->person('student');

        $this->actingAs($student)->get($url)->assertNotFound();

        $this->store($activity, 'top.pdf', collection: 'folder');
        $this->store($activity, 'one.pdf', collection: 'folder', folder: 'Week 1/Slides');
        $this->store($activity, 'not-listed.pdf');

        $response = $this->get($url)->assertOk()->assertDownload('week-one-slides.zip');
        $zip = new ZipArchive;
        $this->assertTrue($zip->open($response->baseResponse->getFile()->getPathname()));
        $names = array_map($zip->getNameIndex(...), range(0, $zip->numFiles - 1));
        $zip->close();
        unlink($response->baseResponse->getFile()->getPathname());
        $this->assertEqualsCanonicalizing(['top.pdf', 'Week 1/Slides/one.pdf'], $names);

        $activity->folder->update(['show_download' => false]);
        $this->get($url)->assertNotFound();
        $this->get(route('activities.show', $activity))->assertSee('one.pdf')->assertDontSee('Download folder');

        $activity->update(['is_visible' => false]);
        $activity->folder->update(['show_download' => true]);
        $this->get($url)->assertNotFound();
        $this->actingAs($this->person('other'))->get($url)->assertNotFound();
    }

    public function test_an_empty_folder_says_so(): void
    {
        $activity = $this->folder();

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertSee('This folder is empty')->assertDontSee('Add files');
        $this->actingAs($this->person('teacher'))->get(route('activities.show', $activity))->assertSee('Add files');
    }

    public function test_the_inline_part_prints_only_when_switched_on(): void
    {
        $activity = $this->folder();
        $this->store($activity, 'one.pdf', collection: 'folder', folder: 'Week 1');
        $print = fn () => trim((string) $this->actingAs($this->person('student'))->view('livewire.resources.inline.folder', ['activity' => $activity->fresh()]));

        $this->assertSame('', $print());

        $this->edit($activity)->assertSet('settings.inline', 0)->set('settings.inline', '1')->call('save')->assertHasNoErrors();
        $this->assertStringContainsString('one.pdf', $print());
        $this->assertStringContainsString('Week 1', $print());
    }

    public function test_a_copy_has_its_own_files(): void
    {
        $activity = $this->folder(['show_expanded' => false]);
        $file = $this->store($activity, 'one.pdf', collection: 'folder', folder: 'Week 1');

        $copy = Outline::duplicate($activity->fresh());

        $this->assertSame(['one.pdf', 'Week 1'], array_values($copy->files()->sole()->only('name', 'folder')));
        $this->assertNotSame($file->path, $copy->files()->sole()->path);
        $this->assertFalse($copy->folder->show_expanded);
    }
}
