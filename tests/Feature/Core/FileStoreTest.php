<?php

namespace Tests\Feature\Core;

use App\Files\FileStore;
use App\Models\Activity;
use App\Models\File;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\ValidationException;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class FileStoreTest extends TestCase
{
    use RefreshDatabase;

    #[TestWith([''])]
    #[TestWith(['only the fir'])]
    public function test_a_file_a_full_disk_dropped_or_cut_short_is_never_called_saved(string $written): void
    {
        Storage::fake('local');
        $source = tempnam(sys_get_temp_dir(), 'full');
        file_put_contents($source, 'only the first part fits');
        $upload = new class($source, 'essay.txt', 'text/plain', null, true) extends UploadedFile
        {
            public static string $written;

            public function storeAs($path, $name = null, $options = []): string
            {
                Storage::disk('local')->put("$path/$name", self::$written);

                return "$path/$name";
            }
        };
        $upload::$written = $written;

        try {
            FileStore::store(Activity::factory()->create(), $upload, 'content', User::factory()->create());
            $this->fail('The file was called saved.');
        } catch (ValidationException $e) {
            $this->assertArrayHasKey('uploads', $e->errors());
        } finally {
            unlink($source);
        }

        $this->assertSame(0, File::count());
        $this->assertSame([], Storage::disk('local')->allFiles());
    }
}
