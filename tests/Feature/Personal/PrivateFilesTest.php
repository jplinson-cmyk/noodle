<?php

namespace Tests\Feature\Personal;

use App\Livewire\My\PrivateFiles;
use App\Models\File;
use App\Models\PrivateFolder;
use App\Models\User;
use App\Personal\PrivateFiles as Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\TestCase;
use ZipArchive;

class PrivateFilesTest extends TestCase
{
    use RefreshDatabase;

    private User $me;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
        $this->me = User::factory()->create();
    }

    private function page(?User $user = null)
    {
        return Livewire::actingAs($user ?? $this->me)->test(PrivateFiles::class);
    }

    public function test_files_and_folders_can_be_added_moved_renamed_and_deleted(): void
    {
        $page = $this->page()->set('name', 'Term 1')->call('createFolder')->assertHasNoErrors()->assertSee('Term 1');
        $folder = PrivateFolder::sole();

        $page->call('open', $folder->id)->set('uploads', [UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf')])->assertHasNoErrors()->assertSee('notes.pdf');
        $page->set('name', 'Inside')->call('createFolder');
        $inside = PrivateFolder::where('name', 'Inside')->sole();
        $this->assertSame($folder->id, $inside->parent_id);

        $page->call('ask', 'rename', 'file', File::sole()->id)->assertSet('name', 'notes.pdf')->set('name', 'essay')->call('rename')->assertSee('essay.pdf');
        $page->call('ask', 'move', 'file', File::sole()->id)->set('target', '')->call('move')->assertViewHas('files', fn ($files) => $files->isEmpty());
        $page->call('open')->assertSee('essay.pdf')->call('show', 'table')->assertSee('essay.pdf')->assertSee('PDF');

        // A folder cannot go inside itself.
        $page->call('ask', 'move', 'folder', $folder->id)->set('target', (string) $inside->id)->call('move')->assertHasErrors('target');
        $page->call('ask', 'move', 'file', File::sole()->id)->set('target', (string) $inside->id)->call('move')->assertHasNoErrors();

        $path = File::sole()->path;
        $page->call('ask', 'delete', 'folder', $folder->id)->call('delete');
        $this->assertDatabaseCount('private_folders', 0);
        $this->assertDatabaseCount('files', 0);
        Storage::disk('local')->assertMissing($path);
    }

    public function test_the_tree_shows_every_folder_at_once_and_is_remembered(): void
    {
        $outer = PrivateFolder::create(['user_id' => $this->me->id, 'name' => 'Term 1']);
        $inner = PrivateFolder::create(['user_id' => $this->me->id, 'parent_id' => $outer->id, 'name' => 'Week 2']);
        PrivateFolder::create(['user_id' => User::factory()->create()->id, 'name' => 'Not mine']);
        Store::add($this->me, UploadedFile::fake()->create('deep.pdf', 1, 'application/pdf'), $inner);
        Store::add($this->me, UploadedFile::fake()->create('top.pdf', 1, 'application/pdf'), null);

        $this->page()->assertDontSee('deep.pdf')->call('show', 'tree')
            ->assertSeeInOrder(['Term 1', 'Week 2', 'deep.pdf', 'top.pdf'])->assertDontSee('Not mine');
        $this->page($this->me->fresh())->assertSee('deep.pdf')->call('show', 'pie')->assertStatus(422);
    }

    public function test_names_cannot_leave_their_folder(): void
    {
        foreach (['../up', 'a\\b', '..', ' . ', "a\nb"] as $name) {
            $this->page()->set('name', $name)->call('createFolder')->assertHasErrors('name');
        }
    }

    public function test_nobody_else_reaches_them_not_even_an_admin(): void
    {
        $file = Store::add($this->me, UploadedFile::fake()->create('diary.pdf', 10, 'application/pdf'), null);
        $folder = PrivateFolder::create(['user_id' => $this->me->id, 'name' => 'Mine']);
        $this->actingAs($this->me)->get(route('files.show', $file))->assertOk();

        foreach ([User::factory()->create(), User::factory()->admin()->create()] as $other) {
            $this->actingAs($other)->get(route('files.show', $file))->assertNotFound();
            $this->page($other)->assertDontSee('diary.pdf')->call('open', $folder->id)->assertNotFound();
            $this->page($other)->call('ask', 'delete', 'file', $file->id)->assertNotFound();
        }
    }

    public function test_there_is_a_limit_for_all_files_together(): void
    {
        $file = Store::add($this->me, UploadedFile::fake()->create('big.pdf', 10, 'application/pdf'), null);
        $file->forceFill(['size' => Store::QUOTA_MB * 1048576 - 100])->save();

        $this->page()->set('uploads', [UploadedFile::fake()->create('more.pdf', 10, 'application/pdf')])->assertHasErrors('uploads');
        $this->page()->set('uploads', [UploadedFile::fake()->create('virus.exe', 1)])->assertHasErrors();
        $this->assertDatabaseCount('files', 1);
    }

    public function test_one_refused_file_does_not_stop_the_others(): void
    {
        $big = Store::add($this->me, UploadedFile::fake()->create('big.pdf', 10, 'application/pdf'), null);
        $big->forceFill(['size' => Store::QUOTA_MB * 1048576 - 5000])->save();

        $this->page()->set('uploads', [
            UploadedFile::fake()->create('virus.exe', 1),
            UploadedFile::fake()->create('one.pdf', 2, 'application/pdf'),
            UploadedFile::fake()->create('huge.pdf', 10, 'application/pdf'),
            UploadedFile::fake()->create('two.pdf', 2, 'application/pdf'),
        ])->assertHasErrors('uploads')->assertSet('uploads', [])
            ->assertSee('virus.exe is not an allowed type')->assertSee('huge.pdf does not fit');

        $this->assertSame(['big.pdf', 'one.pdf', 'two.pdf'], File::orderBy('id')->pluck('name')->all());
    }

    public function test_everything_downloads_as_one_zip_with_its_folders(): void
    {
        $folder = PrivateFolder::create(['user_id' => $this->me->id, 'name' => 'Term 1']);

        foreach ([$folder, null, null] as $in) {
            Store::add($this->me, UploadedFile::fake()->create('notes.pdf', 1, 'application/pdf'), $in);
        }

        Store::add(User::factory()->create(), UploadedFile::fake()->create('other.pdf', 1, 'application/pdf'), null);

        $path = $this->actingAs($this->me)->get(route('user.files.download'))->assertDownload('private-files.zip')->baseResponse->getFile()->getPathname();
        $zip = new ZipArchive;
        $zip->open($path);
        $names = array_filter(array_map(fn (int $i) => $zip->getNameIndex($i), range(0, $zip->numFiles - 1)), fn (string $name) => ! str_ends_with($name, '/'));
        $zip->close();
        unlink($path);

        $this->assertCount(3, $names);
        $this->assertContains('files/Term 1/notes.pdf', $names);
        $this->assertContains('files/notes.pdf', $names);
    }
}
