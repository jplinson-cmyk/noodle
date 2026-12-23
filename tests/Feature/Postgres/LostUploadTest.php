<?php

namespace Tests\Feature\Postgres;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Tests\Feature\Assignments\AssignmentTestCase;

/** Seen once in the first full run on PostgreSQL, with a full disk. The same on every database. */
class LostUploadTest extends AssignmentTestCase
{
    public function test_an_upload_that_is_gone_gives_a_message_and_no_error_page(): void
    {
        $this->activity->assignment->update(['file_types' => 'pdf']);
        $page = $this->home()->set('body', 'One')->set('uploads', [UploadedFile::fake()->createWithContent('a.txt', 'a')]);
        $disk = Storage::disk('tmp-for-tests');
        $disk->delete($disk->allFiles());

        $page->call('saveDraft')->assertHasErrors('uploads.0')->assertSee('The file could not be uploaded.');
        $this->assertNull($this->work());
    }
}
