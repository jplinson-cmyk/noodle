<?php

namespace Tests\Feature\Platform;

use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use App\Settings\Settings;
use Exception;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class FileStoreTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    public function test_it_stores_on_the_private_disk_under_a_random_name(): void
    {
        $file = $this->store(UploadedFile::fake()->create('../../evil/Notes.pdf', 10));

        $this->assertSame('local', $file->disk);
        $this->assertSame('Notes.pdf', $file->name);
        $this->assertSame(10 * 1024, $file->size);
        $this->assertSame('activity', $file->attachable_type);
        $this->assertStringNotContainsString('Notes', $file->path);
        Storage::disk('local')->assertExists($file->path);
    }

    public function test_the_type_comes_from_the_content_not_the_browser(): void
    {
        $path = tempnam(sys_get_temp_dir(), 'noodle');
        file_put_contents($path, "\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\1\0\0\0\1\x08\x06\0\0\0");

        $this->assertSame('image/png', $this->store(new UploadedFile($path, 'photo.png', 'text/html', test: true))->mime);

        file_put_contents($path, '<!DOCTYPE html><html><body><script>alert(1)</script></body></html>');
        $this->assertRefused(new UploadedFile($path, 'photo.png', 'image/png', test: true));
        $this->assertRefused(new UploadedFile($path, 'essay.txt', 'text/plain', test: true));

        unlink($path);
    }

    /** @return array<string, array{string, bool}> */
    public static function names(): array
    {
        return collect([
            'essay.docx' => true, 'essay.odt' => true, 'marks.xlsx' => true, 'old.doc' => true, 'slides.pptx' => true,
            'notes.txt' => true, 'table.csv' => true, 'photo.JPG' => true, 'talk.mp3' => true, 'film.mp4' => true, 'work.zip' => true,
            'page.html' => false, 'page.htm' => false, 'drawing.svg' => false, 'shell.php' => false, 'run.exe' => false,
            'run.bat' => false, 'app.js' => false, 'archive.jar' => false, 'noextension' => false, 'photo.png.php' => false,
        ])->map(fn (bool $allowed, string $name) => [$name, $allowed])->all();
    }

    #[DataProvider('names')]
    public function test_only_safe_kinds_of_file_are_accepted(string $name, bool $allowed): void
    {
        $file = UploadedFile::fake()->create($name, 1);

        $allowed ? $this->assertSame($name, $this->store($file)->name) : $this->assertRefused($file);
    }

    public function test_the_size_limit_is_the_site_setting(): void
    {
        Settings::set('max_upload_mb', 1);

        $this->store(UploadedFile::fake()->create('fits.pdf', 1024));
        $this->assertRefused(UploadedFile::fake()->create('big.pdf', 1025), 'big.pdf is too large. The limit is 1 MB.');
    }

    public function test_a_very_long_name_keeps_its_extension(): void
    {
        $name = $this->store(UploadedFile::fake()->create(str_repeat('é', 300).'.pdf', 1))->name;

        $this->assertSame(255, mb_strlen($name));
        $this->assertStringEndsWith('.pdf', $name);
    }

    public function test_delete_removes_the_row_and_the_content(): void
    {
        $file = $this->store(UploadedFile::fake()->create('a.pdf', 1));

        FileStore::delete($file);

        $this->assertModelMissing($file);
        Storage::disk('local')->assertMissing($file->path);
    }

    public function test_a_rolled_back_delete_keeps_the_content(): void
    {
        $file = $this->store(UploadedFile::fake()->create('a.pdf', 1));

        rescue(fn () => DB::transaction(function () use ($file): void {
            FileStore::delete($file);
            throw new Exception('stop');
        }), report: false);

        $this->assertDatabaseHas('files', ['id' => $file->id]);
        Storage::disk('local')->assertExists($file->path);
    }

    private function store(UploadedFile $file): File
    {
        return FileStore::store(Activity::factory()->create(), $file, 'content', User::factory()->create());
    }

    private function assertRefused(UploadedFile $file, ?string $message = null): void
    {
        $before = File::count();

        try {
            $this->store($file);
        } catch (ValidationException $e) {
            $this->assertSame($before, File::count());
            $message && $this->assertSame($message, $e->getMessage());

            return;
        }

        $this->fail($file->getClientOriginalName().' was accepted.');
    }
}
